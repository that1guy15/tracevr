// ar-panels.js — VR UI panels rendered as 3D WebGL objects via canvas-to-texture
import * as THREE from '../lib/three.module.js';

/**
 * Create an HTML canvas, run the draw callback on it, and return the canvas.
 * @param {number} width — canvas pixel width
 * @param {number} height — canvas pixel height
 * @param {function} drawCallback — called with (ctx, width, height)
 * @returns {HTMLCanvasElement}
 */
function renderPanelCanvas(width, height, drawCallback) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  drawCallback(ctx, width, height);
  return canvas;
}

/**
 * Draw a rounded rectangle path on a canvas context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} r — corner radius
 */
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(Math.round(x + r), Math.round(y));
  ctx.lineTo(Math.round(x + w - r), Math.round(y));
  ctx.arcTo(Math.round(x + w), Math.round(y), Math.round(x + w), Math.round(y + r), r);
  ctx.lineTo(Math.round(x + w), Math.round(y + h - r));
  ctx.arcTo(Math.round(x + w), Math.round(y + h), Math.round(x + w - r), Math.round(y + h), r);
  ctx.lineTo(Math.round(x + r), Math.round(y + h));
  ctx.arcTo(Math.round(x), Math.round(y + h), Math.round(x), Math.round(y + h - r), r);
  ctx.lineTo(Math.round(x), Math.round(y + r));
  ctx.arcTo(Math.round(x), Math.round(y), Math.round(x + r), Math.round(y), r);
  ctx.closePath();
}

// ── Settings Panel Drawing ─────────────────────────────────────────────

/**
 * Draw the settings panel content onto a canvas context.
 * Canvas is 800x1200 (2x for retina sharpness, displayed on 0.4m x 0.6m quad).
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w — canvas width in pixels
 * @param {number} h — canvas height in pixels
 * @param {object} settings — current settings values
 */
function drawSettingsPanel(ctx, w, h, settings) {
  const s = settings || {};
  const opacity = s.opacity != null ? s.opacity : 60;
  const scale = s.scale != null ? s.scale : 1.0;
  const depth = s.depth != null ? s.depth : 2.0;
  const brightness = s.brightness != null ? s.brightness : 0;
  const contrast = s.contrast != null ? s.contrast : 0;
  const invert = s.invert || false;
  const outline = s.outline || false;
  const pinned = s.pinned || false;

  // Clear
  ctx.clearRect(0, 0, w, h);

  // Background — rounded rectangle with semi-transparent dark fill
  const pad = 20;
  roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, 24);
  ctx.fillStyle = 'rgba(10, 10, 15, 0.92)';
  ctx.fill();

  // Subtle border
  ctx.strokeStyle = 'rgba(42, 42, 58, 0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // All coordinates are 2x for retina, so font sizes are doubled
  let y = 80;
  const leftX = 60;
  const rightX = w - 60;

  // Title
  ctx.font = 'bold 40px monospace';
  ctx.fillStyle = '#00E5A0';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('SETTINGS', leftX, y);
  y += 50;

  // Divider
  ctx.beginPath();
  ctx.moveTo(leftX, Math.round(y));
  ctx.lineTo(rightX, Math.round(y));
  ctx.strokeStyle = 'rgba(42, 42, 58, 0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();
  y += 40;

  // Setting rows
  const rows = [
    ['Opacity', `${Math.round(opacity)}%`],
    ['Scale', `${scale.toFixed(1)}m`],
    ['Depth', `${depth.toFixed(2)}m`],
    ['Brightness', `${brightness}`],
    ['Contrast', `${contrast}`],
    ['Invert', invert ? 'On' : 'Off'],
    ['Outline', outline ? 'On' : 'Off'],
    ['Pin', pinned ? 'Pinned' : 'Unpinned'],
  ];

  const rowHeight = 56;
  for (const [label, value] of rows) {
    // Label
    ctx.font = '32px monospace';
    ctx.fillStyle = '#a0a0b0';
    ctx.textAlign = 'left';
    ctx.fillText(label, leftX, Math.round(y));

    // Value
    ctx.font = 'bold 32px monospace';
    ctx.fillStyle = '#e0e0e0';
    ctx.textAlign = 'right';
    ctx.fillText(value, rightX, Math.round(y));

    y += rowHeight;
  }

  y += 20;

  // Divider before controls section
  ctx.beginPath();
  ctx.moveTo(leftX, Math.round(y));
  ctx.lineTo(rightX, Math.round(y));
  ctx.strokeStyle = 'rgba(42, 42, 58, 0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();
  y += 40;

  // Controls header
  ctx.font = 'bold 36px monospace';
  ctx.fillStyle = '#00E5A0';
  ctx.textAlign = 'left';
  ctx.fillText('Controls', leftX, Math.round(y));
  y += 50;

  // Control mappings
  const controlLines = [
    'R Trigger \u2192 Select/Place corner',
    'R Grip \u2192 Move image',
    'R Grip+Stick \u2192 Scale',
    'L Trigger(hold) \u2192 Fine mode',
    'L Grip \u2192 Reset position',
    'X \u2192 Outline | Y \u2192 Opacity',
  ];

  ctx.font = '28px monospace';
  ctx.fillStyle = '#a0a0b0';
  ctx.textAlign = 'left';
  const controlRowHeight = 46;
  for (const line of controlLines) {
    ctx.fillText(line, leftX, Math.round(y));
    y += controlRowHeight;
  }
}

// ── Controls Reference Panel Drawing ───────────────────────────────────

/**
 * Draw the compact controls reference onto a canvas context.
 * Canvas is 1000x750 (2x for retina, displayed on 0.35m x 0.26m quad).
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w — canvas width in pixels
 * @param {number} h — canvas height in pixels
 */
function drawControlsPanel(ctx, w, h) {
  // Clear
  ctx.clearRect(0, 0, w, h);

  // Background
  const pad = 16;
  roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, 20);
  ctx.fillStyle = 'rgba(10, 10, 15, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(42, 42, 58, 0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Three columns
  const colWidth = Math.round((w - pad * 2) / 3);
  const col1X = pad + 40;
  const col2X = pad + colWidth + 40;
  const col3X = pad + colWidth * 2 + 40;

  let headerY = 70;
  const lineHeight = 40;

  // Column headers
  ctx.font = 'bold 32px monospace';
  ctx.fillStyle = '#00E5A0';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('TRIGGER', col1X, headerY);
  ctx.fillText('GRIP', col2X, headerY);
  ctx.fillText('BUTTONS', col3X, headerY);

  // Divider under headers
  const divY = headerY + 24;
  ctx.beginPath();
  ctx.moveTo(pad + 20, Math.round(divY));
  ctx.lineTo(w - pad - 20, Math.round(divY));
  ctx.strokeStyle = 'rgba(42, 42, 58, 0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();

  let y = divY + 36;

  ctx.font = '26px monospace';
  ctx.fillStyle = '#a0a0b0';

  // LEFT column
  ctx.fillText('L Trigger(hold)', col1X, Math.round(y));
  ctx.fillText('  = Fine mode', col1X, Math.round(y + lineHeight));
  ctx.fillText('L Grip = Reset', col1X, Math.round(y + lineHeight * 2));
  ctx.fillText('L Stick = Move', col1X, Math.round(y + lineHeight * 3));

  // RIGHT column
  ctx.fillText('R Trigger', col2X, Math.round(y));
  ctx.fillText('  = Corner sel', col2X, Math.round(y + lineHeight));
  ctx.fillText('R Grip = Drag', col2X, Math.round(y + lineHeight * 2));
  ctx.fillText('R Grip+Y = Scale', col2X, Math.round(y + lineHeight * 3));

  // BUTTONS column
  ctx.fillText('X: Outline', col3X, Math.round(y));
  ctx.fillText('Y: Opacity', col3X, Math.round(y + lineHeight));
  ctx.fillText('A: Undo', col3X, Math.round(y + lineHeight * 2));
  ctx.fillText('B: Panel', col3X, Math.round(y + lineHeight * 3));

  // ── Stick controls section ──
  y += lineHeight * 4 + 16;

  // Divider
  ctx.beginPath();
  ctx.moveTo(pad + 20, Math.round(y));
  ctx.lineTo(w - pad - 20, Math.round(y));
  ctx.strokeStyle = 'rgba(42, 42, 58, 0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();
  y += 30;

  // Header
  ctx.font = 'bold 32px monospace';
  ctx.fillStyle = '#00E5A0';
  ctx.fillText('STICKS', col1X, Math.round(y));
  y += 36;

  ctx.font = '26px monospace';
  ctx.fillStyle = '#a0a0b0';
  ctx.fillText('L Stick \u2192 Move X/Y', col1X, Math.round(y));
  ctx.fillText('R Stick X \u2192 Rotate', col2X, Math.round(y));
  y += lineHeight;
  ctx.fillText('R Stick Y \u2192 Depth', col1X, Math.round(y));
}

// ── VRPanels Class ─────────────────────────────────────────────────────

export class VRPanels {
  /**
   * @param {THREE.Scene} scene — the Three.js scene to add panel meshes to
   */
  constructor(scene) {
    this.scene = scene;

    // Settings panel (canvas 800x1200, quad 0.4m x 0.6m)
    this._settingsCanvas = null;
    this._settingsTexture = null;
    this._settingsMesh = null;

    // Controls reference panel (canvas 1000x750, quad 0.35m x 0.26m)
    this._controlsCanvas = null;
    this._controlsTexture = null;
    this._controlsMesh = null;

    // Current settings state for redraw
    this._currentSettings = {
      opacity: 60,
      scale: 1.0,
      depth: 2.0,
      brightness: 0,
      contrast: 0,
      invert: false,
      outline: false,
      pinned: false,
    };

    // Positioning flags
    this._needsRepositionSettings = false;
    this._needsRepositionControls = false;

    this._initSettingsPanel();
    this._initControlsPanel();
  }

  /**
   * Create the settings panel mesh (hidden by default).
   * @private
   */
  _initSettingsPanel() {
    // 2x resolution for retina sharpness
    const canvasW = 800;
    const canvasH = 1200;

    this._settingsCanvas = renderPanelCanvas(canvasW, canvasH, (ctx, w, h) => {
      drawSettingsPanel(ctx, w, h, this._currentSettings);
    });

    this._settingsTexture = new THREE.CanvasTexture(this._settingsCanvas);
    this._settingsTexture.colorSpace = THREE.SRGBColorSpace;
    this._settingsTexture.minFilter = THREE.LinearFilter;
    this._settingsTexture.magFilter = THREE.LinearFilter;
    this._settingsTexture.generateMipmaps = false;

    // Quad size in meters (0.4m x 0.6m)
    const geometry = new THREE.PlaneGeometry(0.4, 0.6);
    const material = new THREE.MeshBasicMaterial({
      map: this._settingsTexture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });

    this._settingsMesh = new THREE.Mesh(geometry, material);
    this._settingsMesh.renderOrder = 999;
    this._settingsMesh.visible = false;
    this.scene.add(this._settingsMesh);
  }

  /**
   * Create the controls reference panel mesh (hidden by default).
   * @private
   */
  _initControlsPanel() {
    // 2x resolution for retina sharpness
    const canvasW = 1000;
    const canvasH = 750;

    this._controlsCanvas = renderPanelCanvas(canvasW, canvasH, (ctx, w, h) => {
      drawControlsPanel(ctx, w, h);
    });

    this._controlsTexture = new THREE.CanvasTexture(this._controlsCanvas);
    this._controlsTexture.colorSpace = THREE.SRGBColorSpace;
    this._controlsTexture.minFilter = THREE.LinearFilter;
    this._controlsTexture.magFilter = THREE.LinearFilter;
    this._controlsTexture.generateMipmaps = false;

    // Quad size in meters (0.35m x 0.26m)
    const geometry = new THREE.PlaneGeometry(0.35, 0.26);
    const material = new THREE.MeshBasicMaterial({
      map: this._controlsTexture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });

    this._controlsMesh = new THREE.Mesh(geometry, material);
    this._controlsMesh.renderOrder = 999;
    this._controlsMesh.visible = false;
    this.scene.add(this._controlsMesh);
  }

  /**
   * Show or hide the settings panel.
   * @param {boolean} visible
   */
  showSettings(visible) {
    if (!this._settingsMesh) return;
    this._settingsMesh.visible = visible;
    if (visible) {
      this._needsRepositionSettings = true;
    }
  }

  /**
   * Show or hide the controls reference panel.
   * @param {boolean} visible
   */
  showControls(visible) {
    if (!this._controlsMesh) return;
    this._controlsMesh.visible = visible;
    if (visible) {
      this._needsRepositionControls = true;
    }
  }

  /**
   * Update the settings values displayed on the panel.
   * Re-renders the canvas and pushes the updated texture to the GPU.
   * @param {object} settings
   * @param {number} [settings.opacity] — 0-100
   * @param {number} [settings.scale] — meters
   * @param {number} [settings.brightness]
   * @param {number} [settings.contrast]
   * @param {boolean} [settings.invert]
   * @param {boolean} [settings.outline]
   * @param {boolean} [settings.pinned]
   */
  updateSettings(settings) {
    // Merge incoming values with current state
    if (settings.opacity != null) this._currentSettings.opacity = settings.opacity;
    if (settings.scale != null) this._currentSettings.scale = settings.scale;
    if (settings.depth != null) this._currentSettings.depth = settings.depth;
    if (settings.brightness != null) this._currentSettings.brightness = settings.brightness;
    if (settings.contrast != null) this._currentSettings.contrast = settings.contrast;
    if (settings.invert != null) this._currentSettings.invert = settings.invert;
    if (settings.outline != null) this._currentSettings.outline = settings.outline;
    if (settings.pinned != null) this._currentSettings.pinned = settings.pinned;

    // Re-render the settings canvas
    if (this._settingsCanvas) {
      const ctx = this._settingsCanvas.getContext('2d');
      drawSettingsPanel(ctx, this._settingsCanvas.width, this._settingsCanvas.height, this._currentSettings);
    }

    // Push updated canvas to GPU
    if (this._settingsTexture) {
      this._settingsTexture.needsUpdate = true;
    }
  }

  /**
   * Position panels relative to the XR camera.
   * Only repositions when panels are first shown (to avoid per-frame jitter).
   * @param {THREE.Camera} camera — the XR camera
   */
  updatePosition(camera) {
    if (!camera) return;

    if (this._needsRepositionSettings && this._settingsMesh && this._settingsMesh.visible) {
      this._needsRepositionSettings = false;

      // Position 0.6m to the left, 0.3m forward from camera, at eye height
      const forward = new THREE.Vector3(0, 0, -0.3);
      forward.applyQuaternion(camera.quaternion);

      const left = new THREE.Vector3(-0.6, 0, 0);
      left.applyQuaternion(camera.quaternion);

      const pos = camera.position.clone().add(forward).add(left);
      pos.y = camera.position.y; // Keep at eye height

      this._settingsMesh.position.copy(pos);
      this._settingsMesh.lookAt(camera.position);
    }

    if (this._needsRepositionControls && this._controlsMesh && this._controlsMesh.visible) {
      this._needsRepositionControls = false;

      // Position below the settings panel
      if (this._settingsMesh && this._settingsMesh.visible) {
        const belowSettings = this._settingsMesh.position.clone();
        // Move down by half the settings panel height + gap + half controls panel height
        belowSettings.y -= (0.6 / 2) + 0.03 + (0.26 / 2);
        this._controlsMesh.position.copy(belowSettings);
      } else {
        // Fallback: position to the left and below camera
        const forward = new THREE.Vector3(0, 0, -0.3);
        forward.applyQuaternion(camera.quaternion);

        const left = new THREE.Vector3(-0.6, 0, 0);
        left.applyQuaternion(camera.quaternion);

        const pos = camera.position.clone().add(forward).add(left);
        pos.y = camera.position.y - 0.3;

        this._controlsMesh.position.copy(pos);
      }

      this._controlsMesh.lookAt(camera.position);
    }
  }

  /**
   * Clean up all panel resources — remove meshes from scene, dispose GPU objects.
   */
  dispose() {
    if (this._settingsMesh) {
      this.scene.remove(this._settingsMesh);
      this._settingsMesh.geometry.dispose();
      this._settingsMesh.material.dispose();
      this._settingsMesh = null;
    }
    if (this._settingsTexture) {
      this._settingsTexture.dispose();
      this._settingsTexture = null;
    }
    this._settingsCanvas = null;

    if (this._controlsMesh) {
      this.scene.remove(this._controlsMesh);
      this._controlsMesh.geometry.dispose();
      this._controlsMesh.material.dispose();
      this._controlsMesh = null;
    }
    if (this._controlsTexture) {
      this._controlsTexture.dispose();
      this._controlsTexture = null;
    }
    this._controlsCanvas = null;
  }
}
