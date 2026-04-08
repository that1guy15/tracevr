// ar-renderer.js — Three.js scene management for WebXR AR
import * as THREE from '../lib/three.module.js';

export class ARRenderer {
  constructor() {
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.mesh = null;
    this.imageWidth = 1.0;
    this.imageHeight = 1.0;
    this.pinned = false;
  }

  /**
   * Initialize the Three.js renderer with an existing XR session.
   * @param {XRSession} session
   * @returns {THREE.WebGLRenderer}
   */
  init(session) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, 1, 0.01, 100);

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true,
    });
    this.renderer.setPixelRatio(1); // No supersampling
    this.renderer.setClearColor(0x000000, 0); // Transparent for passthrough
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    this.renderer.xr.setSession(session);

    return this.renderer;
  }

  /**
   * Load a processed image as a textured quad.
   * @param {string} dataURL — the processed image data URL
   * @param {number} widthMeters — desired width in meters
   */
  loadImage(dataURL, widthMeters) {
    // Remove previous mesh if any
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.map?.dispose();
      this.mesh.material.dispose();
      this.mesh = null;
    }

    const texture = new THREE.TextureLoader().load(dataURL);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;

    // We need image dimensions to compute aspect ratio
    const img = new Image();
    img.onload = () => {
      const aspect = img.width / img.height;
      const w = widthMeters;
      const h = widthMeters / aspect;
      this.imageWidth = w;
      this.imageHeight = h;

      const geometry = new THREE.PlaneGeometry(w, h);
      const material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 1.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });

      this.mesh = new THREE.Mesh(geometry, material);
      this.mesh.position.set(0, 1.5, -2); // Eye height, 2m forward
      this.scene.add(this.mesh);
    };
    img.src = dataURL;
  }

  /**
   * Set the opacity of the image quad.
   * @param {number} value — 0.0 to 1.0
   */
  setOpacity(value) {
    if (this.mesh) {
      this.mesh.material.opacity = value;
    }
  }

  /**
   * Set the position of the image quad.
   */
  setPosition(x, y, z) {
    if (this.mesh) {
      this.mesh.position.set(x, y, z);
    }
  }

  /**
   * Get the current position of the mesh.
   */
  getPosition() {
    if (this.mesh) {
      return { x: this.mesh.position.x, y: this.mesh.position.y, z: this.mesh.position.z };
    }
    return { x: 0, y: 1.5, z: -2 };
  }

  /**
   * Set the yaw rotation (around Y axis).
   * @param {number} yaw — radians
   */
  setRotation(yaw) {
    if (this.mesh) {
      this.mesh.rotation.y = yaw;
    }
  }

  /**
   * Get the current Y rotation.
   */
  getRotation() {
    return this.mesh ? this.mesh.rotation.y : 0;
  }

  /**
   * Set the scale of the image quad (width in meters).
   * Recomputes geometry to maintain aspect ratio.
   * @param {number} meters — width in meters
   */
  setScale(meters) {
    if (!this.mesh) return;
    const aspect = this.imageWidth / this.imageHeight;
    const scaleX = meters / this.imageWidth;
    const scaleY = (meters / aspect) / this.imageHeight;
    this.mesh.scale.set(scaleX, scaleY, 1);
  }

  /**
   * Get the current effective scale (width in meters).
   */
  getScale() {
    if (!this.mesh) return 1.0;
    return this.imageWidth * this.mesh.scale.x;
  }

  /**
   * Set pinned state.
   */
  setPinned(pinned) {
    this.pinned = pinned;
  }

  /**
   * Reset image to center position (2m in front of camera).
   * @param {THREE.Camera} camera — the XR camera
   */
  resetPosition(camera) {
    if (!this.mesh || !camera) return;
    // Place 2m in front of camera
    const direction = new THREE.Vector3(0, 0, -2);
    direction.applyQuaternion(camera.quaternion);
    const pos = camera.position.clone().add(direction);
    pos.y = Math.max(0, camera.position.y); // Keep at eye height, never below floor
    this.mesh.position.copy(pos);
    this.mesh.rotation.y = 0;
  }

  /**
   * Render one frame.
   * @param {number} timestamp
   * @param {XRFrame} frame
   */
  render(timestamp, frame) {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Clean up resources.
   */
  dispose() {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.map?.dispose();
      this.mesh.material.dispose();
      this.mesh = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    this.scene = null;
    this.camera = null;
  }
}
