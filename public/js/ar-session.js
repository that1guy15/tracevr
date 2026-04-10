// ar-session.js — WebXR immersive-ar session lifecycle
import { ARRenderer } from './ar-renderer.js';

export class ARSession {
  constructor() {
    this.xrSession = null;
    this.refSpace = null;
    this.arRenderer = new ARRenderer();
    this.onSessionEnd = null;
    this.onFrameCallback = null;
    this._active = false;
  }

  /**
   * Check if immersive-ar is supported.
   * @returns {Promise<boolean>}
   */
  static async isSupported() {
    try {
      if (!navigator.xr) return false;
      return await navigator.xr.isSessionSupported('immersive-ar');
    } catch {
      return false;
    }
  }

  /**
   * Get the ARRenderer instance.
   */
  getRenderer() {
    return this.arRenderer;
  }

  /**
   * Start an immersive-ar session.
   * CRITICAL: This must be called synchronously inside a user gesture (click handler).
   * Pre-process the image BEFORE calling this.
   *
   * @param {string} imageDataURL — fully processed image as data URL
   * @param {object} settings — { opacity, scale }
   * @returns {Promise<void>}
   */
  async start(imageDataURL, settings, overlayElement) {
    if (this._active) return;

    // Build session options with DOM overlay for in-VR HTML UI
    const sessionInit = {
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['hand-tracking', 'dom-overlay'],
    };

    // DOM overlay makes HTML visible and interactive inside immersive-ar
    if (overlayElement) {
      sessionInit.domOverlay = { root: overlayElement };
    }

    // Request the XR session — must be in sync click handler context
    this.xrSession = await navigator.xr.requestSession('immersive-ar', sessionInit);

    this._active = true;

    // Check if DOM overlay was actually granted
    if (this.xrSession.domOverlayState) {
      console.log('[TraceVR] DOM overlay type:', this.xrSession.domOverlayState.type);
      this.domOverlayActive = true;
    } else {
      console.warn('[TraceVR] DOM overlay was NOT granted by the browser');
      this.domOverlayActive = false;
    }

    // Get reference space
    this.refSpace = await this.xrSession.requestReferenceSpace('local-floor');

    // Initialize renderer with the session
    const renderer = this.arRenderer.init(this.xrSession);

    // Load the image quad
    this.arRenderer.loadImage(imageDataURL, settings.scale || 1.0);
    this.arRenderer.setOpacity((settings.opacity || 60) / 100);

    // Handle session end
    this.xrSession.addEventListener('end', () => {
      this._active = false;
      this.arRenderer.dispose();
      this.xrSession = null;
      this.refSpace = null;
      if (this.onSessionEnd) this.onSessionEnd();
    });

    // Start the render loop
    renderer.setAnimationLoop((timestamp, frame) => {
      if (!this._active || !frame) return;

      // Allow external frame processing (controller input)
      if (this.onFrameCallback) {
        this.onFrameCallback(this.xrSession, frame, this.refSpace);
      }

      this.arRenderer.render(timestamp, frame);
    });
  }

  /**
   * End the AR session.
   */
  async stop() {
    if (this.xrSession) {
      await this.xrSession.end();
    }
  }

  /**
   * Check if a session is currently active.
   */
  isActive() {
    return this._active;
  }

  /**
   * Get the reference space.
   */
  getReferenceSpace() {
    return this.refSpace;
  }

  /**
   * Get the XR session.
   */
  getSession() {
    return this.xrSession;
  }
}
