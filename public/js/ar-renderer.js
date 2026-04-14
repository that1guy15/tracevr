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
    this.handles = [];

    // Laser pointer rays (one per hand)
    this._rays = {};       // { left: THREE.Line, right: THREE.Line }
    this._cursors = {};    // { left: THREE.Mesh, right: THREE.Mesh }
    this._hoveredHandle = null; // Currently hovered handle
    this._depthLabels = {};    // { left: { sprite, canvas, texture }, right: ... }
    this._closeButton = null;  // 3D close button sprite
    this._closeHovered = false;
    this.onCloseRequest = null; // () => void — called when close button is activated

    // Canvas lock
    this._canvasLocked = false;
    this._canvasBorder = null;  // THREE.LineLoop showing canvas bounds
    this._previewRect = null;   // dashed rectangle preview during drag

    // 3D HUD buttons (visible in VR, unlike DOM overlay)
    this._hudButtons = {};     // { id: { sprite, canvas, texture, callback } }
    this._hoveredButton = null;

    // 3D status text + point markers
    this._statusSprite = null;
    this._statusCanvas = null;
    this._statusTexture = null;
    this._pointMarkers = [];   // spheres showing captured anchor points
  }

  /**
   * Initialize the Three.js renderer with an existing XR session.
   * @param {XRSession} session
   * @returns {THREE.WebGLRenderer}
   */
  init(session) {
    this.scene = new THREE.Scene();
    // Ambient light needed for MeshStandardMaterial corner handles
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));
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

    // Remove previous handles
    this._disposeHandles();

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

      // Create corner handle meshes
      this._createHandles();
      this.updateHandlePositions();
      this.setHandlesVisible(!this.pinned);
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
      this.updateHandlePositions();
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
      this.updateHandlePositions();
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
    this.updateHandlePositions();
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
    this.setHandlesVisible(!pinned);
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
    this.updateHandlePositions();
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
    this.removePreviewRect();
    this._removeCanvasBorder();
    this._disposeHudButtons();
    this._disposeCloseButton();
    this._disposeStatus();
    this.clearPointMarkers();
    this._disposeRays();
    this._disposeDepthLabels();
    this._disposeHandles();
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

  /**
   * Emergency reset — puts image back to default position/scale regardless of state.
   */
  resetToDefault() {
    if (!this.mesh) return;
    this.mesh.position.set(0, 1.5, -2);
    this.mesh.rotation.set(0, 0, 0);
    this.mesh.scale.set(1, 1, 1);
    this.pinned = false;
    this.setHandlesVisible(true);
    this.updateHandlePositions();
  }

  // ── Laser Pointer Ray ──────────────────────────────────────────────

  /**
   * Create or get a laser ray + cursor for the given hand.
   * @param {string} hand — 'left' or 'right'
   */
  _ensureRay(hand) {
    if (!this.scene) return;

    if (!this._rays[hand]) {
      // Laser line — thin bright line from controller
      const lineGeo = new THREE.BufferGeometry();
      const positions = new Float32Array(6); // 2 points x 3 coords
      lineGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const lineMat = new THREE.LineBasicMaterial({
        color: 0x00E5A0,
        transparent: true,
        opacity: 0.6,
        depthTest: false,
      });
      const ray = new THREE.Line(lineGeo, lineMat);
      ray.renderOrder = 998;
      ray.frustumCulled = false;
      ray.visible = false;
      this.scene.add(ray);
      this._rays[hand] = ray;
    }

    if (!this._cursors[hand]) {
      // Cursor dot at the end of the ray
      const cursorGeo = new THREE.SphereGeometry(0.015, 8, 8);
      const cursorMat = new THREE.MeshBasicMaterial({
        color: 0x00E5A0,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      });
      const cursor = new THREE.Mesh(cursorGeo, cursorMat);
      cursor.renderOrder = 998;
      cursor.visible = false;
      this.scene.add(cursor);
      this._cursors[hand] = cursor;
    }
  }

  /**
   * Update the laser pointer ray for a hand.
   * Call this every frame with the controller's ray data.
   * @param {string} hand — 'left' or 'right'
   * @param {THREE.Vector3} origin — ray start (controller position)
   * @param {THREE.Vector3} direction — ray direction (normalized)
   * @param {number} cursorDepth — depth cursor distance in meters (default 2)
   */
  updateRay(hand, origin, direction, cursorDepth = 2.0) {
    this._ensureRay(hand);
    const ray = this._rays[hand];
    const cursor = this._cursors[hand];
    if (!ray || !cursor) return;

    ray.visible = true;
    cursor.visible = true;

    const dir = direction.clone().normalize();
    const SCAN_LENGTH = 5; // Always scan 5m for handle hover detection

    // Check if ray is near any handle — scan full range regardless of cursorDepth
    let hitHandle = null;
    let hitDist = SCAN_LENGTH;

    if (this.handles.length > 0) {
      for (const handle of this.handles) {
        if (!handle.visible) continue;
        const toHandle = handle.position.clone().sub(origin);
        const t = toHandle.dot(dir);
        if (t < 0 || t > SCAN_LENGTH) continue;
        const closest = origin.clone().add(dir.clone().multiplyScalar(t));
        const dist = closest.distanceTo(handle.position);
        if (dist < 0.25 && t < hitDist) {
          hitDist = t;
          hitHandle = handle;
        }
      }
    }

    // Update ray line geometry
    const positions = ray.geometry.attributes.position.array;
    positions[0] = origin.x;
    positions[1] = origin.y;
    positions[2] = origin.z;

    if (hitHandle) {
      // Ray ends at the handle — cursor snaps to handle position
      positions[3] = hitHandle.position.x;
      positions[4] = hitHandle.position.y;
      positions[5] = hitHandle.position.z;
      cursor.position.copy(hitHandle.position);

      // Yellow when hovering a handle
      ray.material.color.set(0xFFD700);
      ray.material.opacity = 0.9;
      cursor.material.color.set(0xFFD700);
      cursor.scale.set(2, 2, 2);

      // Hide depth label when snapped to handle
      this._hideDepthLabel(hand);
    } else {
      // Ray ends at user-controlled cursorDepth
      const end = origin.clone().add(dir.clone().multiplyScalar(cursorDepth));
      positions[3] = end.x;
      positions[4] = end.y;
      positions[5] = end.z;
      cursor.position.copy(end);

      // Default green
      ray.material.color.set(0x00E5A0);
      ray.material.opacity = 0.6;
      cursor.material.color.set(0x00E5A0);

      // Scale cursor with distance so it stays visible at range
      const cursorScale = Math.max(1, cursorDepth * 0.5);
      cursor.scale.set(cursorScale, cursorScale, cursorScale);

      // Show depth distance label next to cursor
      this._updateDepthLabel(hand, end, cursorDepth);

      // Check HUD button hover — turn ray color when pointing at a button
      const hoveredBtn = this.checkHudButtonHit(origin, direction);
      if (hoveredBtn === '__close__') {
        ray.material.color.set(0xFF4757);
        ray.material.opacity = 0.9;
        cursor.material.color.set(0xFF4757);
      } else if (hoveredBtn) {
        ray.material.color.set(0x00E5A0);
        ray.material.opacity = 0.9;
        cursor.material.color.set(0xFFD700);
      }
    }

    ray.geometry.attributes.position.needsUpdate = true;

    // Highlight/unhighlight handles on hover
    if (hitHandle !== this._hoveredHandle) {
      // Unhighlight old
      if (this._hoveredHandle && this._hoveredHandle.userData._originalColor) {
        this._hoveredHandle.material.color.set(this._hoveredHandle.userData._originalColor);
        this._hoveredHandle.scale.set(1, 1, 1);
      }
      // Highlight new
      if (hitHandle) {
        hitHandle.userData._originalColor = hitHandle.material.color.getHex();
        hitHandle.material.color.set(0xFFD700);
        hitHandle.scale.set(1.5, 1.5, 1.5);
      }
      this._hoveredHandle = hitHandle;
    }
  }

  /**
   * Hide a specific hand's ray.
   * @param {string} hand
   */
  hideRay(hand) {
    if (this._rays[hand]) this._rays[hand].visible = false;
    if (this._cursors[hand]) this._cursors[hand].visible = false;
    this._hideDepthLabel(hand);
  }

  /**
   * Dispose all ray visuals.
   */
  _disposeRays() {
    for (const hand of ['left', 'right']) {
      if (this._rays[hand]) {
        this.scene?.remove(this._rays[hand]);
        this._rays[hand].geometry.dispose();
        this._rays[hand].material.dispose();
      }
      if (this._cursors[hand]) {
        this.scene?.remove(this._cursors[hand]);
        this._cursors[hand].geometry.dispose();
        this._cursors[hand].material.dispose();
      }
    }
    this._rays = {};
    this._cursors = {};
    this._hoveredHandle = null;
  }

  // ── Canvas Lock ─────────────────────────────────────────────────────

  /**
   * Lock the image to a canvas surface defined by two corner points.
   * The image is fitted to fill the rectangle and all movement is blocked.
   * @param {THREE.Vector3} point1 — first corner
   * @param {THREE.Vector3} point2 — opposite corner
   */
  lockToCanvas(point1, point2) {
    if (!this.mesh) return;

    // Determine top-left and bottom-right based on Y values
    let tl, br;
    if (point1.y >= point2.y) {
      tl = new THREE.Vector3(Math.min(point1.x, point2.x), point1.y, (point1.z + point2.z) / 2);
      br = new THREE.Vector3(Math.max(point1.x, point2.x), point2.y, (point1.z + point2.z) / 2);
    } else {
      tl = new THREE.Vector3(Math.min(point1.x, point2.x), point2.y, (point1.z + point2.z) / 2);
      br = new THREE.Vector3(Math.max(point1.x, point2.x), point1.y, (point1.z + point2.z) / 2);
    }

    // Compute canvas dimensions and center
    const canvasWidth = Math.abs(br.x - tl.x);
    const canvasHeight = Math.abs(tl.y - br.y);
    const center = new THREE.Vector3().addVectors(tl, br).multiplyScalar(0.5);

    if (canvasWidth <= 0 || canvasHeight <= 0) return;

    // Fit image to canvas, maintaining aspect ratio
    const scaleFromW = canvasWidth / this.imageWidth;
    const scaleFromH = canvasHeight / this.imageHeight;
    // Use the SMALLER scale so the image fits INSIDE the canvas
    let scaleFactor = Math.min(scaleFromW, scaleFromH);
    const minScale = 0.05 / this.imageWidth;
    scaleFactor = Math.max(scaleFactor, minScale);

    this.mesh.scale.set(scaleFactor, scaleFactor, 1);
    this.mesh.position.copy(center);
    this.mesh.rotation.y = 0;
    this.updateHandlePositions();

    // Hide corner handles — image is locked
    this.setHandlesVisible(false);

    // Draw a visible border showing the canvas bounds
    this._createCanvasBorder(tl, br);

    this._canvasLocked = true;
    this.pinned = true; // Also pin to prevent any movement
  }

  /**
   * Release the canvas lock, allowing free movement again.
   */
  releaseCanvas() {
    this._canvasLocked = false;
    this.pinned = false;
    this.setHandlesVisible(true);
    this._removeCanvasBorder();
  }

  /**
   * Draw a faint green border rectangle showing the canvas bounds.
   */
  _createCanvasBorder(tl, br) {
    this._removeCanvasBorder();

    const tr = new THREE.Vector3(br.x, tl.y, tl.z);
    const bl = new THREE.Vector3(tl.x, br.y, br.z);

    const points = [
      tl.clone(), tr.clone(), br.clone(), bl.clone(), tl.clone()
    ];
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: 0x00E5A0,
      transparent: true,
      opacity: 0.5,
      depthTest: false,
    });
    this._canvasBorder = new THREE.LineLoop(geometry, material);
    this._canvasBorder.renderOrder = 997;
    this.scene.add(this._canvasBorder);
  }

  _removeCanvasBorder() {
    if (this._canvasBorder) {
      this.scene.remove(this._canvasBorder);
      this._canvasBorder.geometry.dispose();
      this._canvasBorder.material.dispose();
      this._canvasBorder = null;
    }
  }

  /**
   * Show a live preview rectangle (dashed) between two points.
   * Call every frame while dragging. Updates in place.
   * @param {THREE.Vector3} p1
   * @param {THREE.Vector3} p2
   * @param {number} color — hex color (default cyan)
   */
  updatePreviewRect(p1, p2, color = 0x00B8D4) {
    if (!this.scene) return;

    const tl = new THREE.Vector3(Math.min(p1.x, p2.x), Math.max(p1.y, p2.y), (p1.z + p2.z) / 2);
    const tr = new THREE.Vector3(Math.max(p1.x, p2.x), Math.max(p1.y, p2.y), (p1.z + p2.z) / 2);
    const br = new THREE.Vector3(Math.max(p1.x, p2.x), Math.min(p1.y, p2.y), (p1.z + p2.z) / 2);
    const bl = new THREE.Vector3(Math.min(p1.x, p2.x), Math.min(p1.y, p2.y), (p1.z + p2.z) / 2);

    const points = [tl, tr, br, bl, tl];

    if (this._previewRect) {
      // Update existing geometry
      const positions = [];
      for (const pt of points) positions.push(pt.x, pt.y, pt.z);
      this._previewRect.geometry.setAttribute(
        'position', new THREE.Float32BufferAttribute(positions, 3)
      );
      this._previewRect.geometry.attributes.position.needsUpdate = true;
      this._previewRect.visible = true;
    } else {
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const material = new THREE.LineDashedMaterial({
        color: color,
        dashSize: 0.03,
        gapSize: 0.02,
        transparent: true,
        opacity: 0.8,
        depthTest: false,
      });
      this._previewRect = new THREE.Line(geometry, material);
      this._previewRect.computeLineDistances();
      this._previewRect.renderOrder = 997;
      this.scene.add(this._previewRect);
    }
  }

  hidePreviewRect() {
    if (this._previewRect) this._previewRect.visible = false;
  }

  removePreviewRect() {
    if (this._previewRect) {
      this.scene.remove(this._previewRect);
      this._previewRect.geometry.dispose();
      this._previewRect.material.dispose();
      this._previewRect = null;
    }
  }

  // ── 3D HUD Button System ────────────────────────────────────────────

  /**
   * Create a 3D HUD button (canvas-texture sprite).
   * @param {string} id — unique button ID
   * @param {string} label — text on the button
   * @param {string} bgColor — background color (CSS)
   * @param {string} textColor — text color (CSS)
   * @param {function} callback — called when laser trigger hits it
   */
  createHudButton(id, label, bgColor = 'rgba(0, 229, 160, 0.85)', textColor = '#ffffff', callback = null) {
    if (this._hudButtons[id]) this.removeHudButton(id);
    if (!this.scene) return;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    this._drawHudButton(canvas, label, bgColor, textColor, false);

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;

    const mat = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.12, 0.045, 1);
    sprite.renderOrder = 1000;
    sprite.frustumCulled = false;
    sprite.visible = true;
    this.scene.add(sprite);

    this._hudButtons[id] = { sprite, canvas, texture, label, bgColor, textColor, callback };
  }

  _drawHudButton(canvas, label, bgColor, textColor, hovered) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, 256, 96);

    // Background
    ctx.beginPath();
    ctx.roundRect(4, 4, 248, 88, 16);
    ctx.fillStyle = bgColor;
    ctx.fill();
    if (hovered) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    // Text
    ctx.font = 'bold 36px monospace';
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 48);
  }

  /**
   * Update a button's label text.
   */
  updateHudButtonLabel(id, label) {
    const btn = this._hudButtons[id];
    if (!btn) return;
    btn.label = label;
    this._drawHudButton(btn.canvas, label, btn.bgColor, btn.textColor, false);
    btn.texture.needsUpdate = true;
  }

  /**
   * Show or hide a HUD button.
   */
  setHudButtonVisible(id, visible) {
    const btn = this._hudButtons[id];
    if (btn) btn.sprite.visible = visible;
  }

  /**
   * Remove a HUD button.
   */
  removeHudButton(id) {
    const btn = this._hudButtons[id];
    if (!btn) return;
    if (this.scene) this.scene.remove(btn.sprite);
    btn.sprite.material.dispose();
    btn.texture.dispose();
    delete this._hudButtons[id];
  }

  /**
   * Position all HUD buttons relative to the camera.
   * Layout: bottom-center row, close button top-right.
   * @param {THREE.Camera} camera
   */
  updateHudPositions(camera) {
    if (!camera) return;

    // Close button — top-right
    if (!this._closeButton) this._createCloseButton();
    if (this._closeButton) {
      const fwd = new THREE.Vector3(0, 0, -0.5);
      const rt = new THREE.Vector3(0.25, 0, 0);
      const up = new THREE.Vector3(0, 0.18, 0);
      fwd.applyQuaternion(camera.quaternion);
      rt.applyQuaternion(camera.quaternion);
      up.applyQuaternion(camera.quaternion);
      this._closeButton.position.copy(camera.position.clone().add(fwd).add(rt).add(up));
    }

    // HUD buttons — bottom-center row
    const visibleBtns = Object.values(this._hudButtons).filter(b => b.sprite.visible);
    const count = visibleBtns.length;
    if (count === 0) return;

    const spacing = 0.14;
    const startX = -((count - 1) * spacing) / 2;

    for (let i = 0; i < count; i++) {
      const btn = visibleBtns[i];
      const fwd = new THREE.Vector3(0, 0, -0.5);
      const rt = new THREE.Vector3(startX + i * spacing, 0, 0);
      const dn = new THREE.Vector3(0, -0.2, 0);
      fwd.applyQuaternion(camera.quaternion);
      rt.applyQuaternion(camera.quaternion);
      dn.applyQuaternion(camera.quaternion);
      btn.sprite.position.copy(camera.position.clone().add(fwd).add(rt).add(dn));
    }

    // Status text — top-center
    this.updateStatusPosition(camera);
  }

  /**
   * Check if a ray hits any HUD button. Returns the hit button ID or null.
   * Also handles hover visual feedback.
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} direction
   * @returns {string|null} button ID
   */
  checkHudButtonHit(origin, direction) {
    const dir = direction.clone().normalize();
    let hitId = null;
    let hitDist = Infinity;

    // Check close button
    if (this._closeButton) {
      const toBtn = this._closeButton.position.clone().sub(origin);
      const t = toBtn.dot(dir);
      if (t > 0 && t < 2) {
        const closest = origin.clone().add(dir.clone().multiplyScalar(t));
        const dist = closest.distanceTo(this._closeButton.position);
        if (dist < 0.06 && t < hitDist) {
          hitId = '__close__';
          hitDist = t;
        }
      }
      const isCloseHovered = hitId === '__close__';
      if (isCloseHovered !== this._closeHovered) {
        this._closeHovered = isCloseHovered;
        this._closeButton.scale.set(isCloseHovered ? 0.11 : 0.08, isCloseHovered ? 0.11 : 0.08, 1);
      }
    }

    // Check HUD buttons
    let newHovered = null;
    for (const [id, btn] of Object.entries(this._hudButtons)) {
      if (!btn.sprite.visible) continue;
      const toBtn = btn.sprite.position.clone().sub(origin);
      const t = toBtn.dot(dir);
      if (t < 0 || t > 2) continue;
      const closest = origin.clone().add(dir.clone().multiplyScalar(t));
      const dist = closest.distanceTo(btn.sprite.position);
      if (dist < 0.07 && t < hitDist) {
        hitId = id;
        hitDist = t;
        newHovered = id;
      }
    }

    // Hover feedback
    if (newHovered !== this._hoveredButton) {
      // Un-hover old
      if (this._hoveredButton && this._hudButtons[this._hoveredButton]) {
        const old = this._hudButtons[this._hoveredButton];
        this._drawHudButton(old.canvas, old.label, old.bgColor, old.textColor, false);
        old.texture.needsUpdate = true;
        old.sprite.scale.set(0.12, 0.045, 1);
      }
      // Hover new
      if (newHovered && this._hudButtons[newHovered]) {
        const btn = this._hudButtons[newHovered];
        this._drawHudButton(btn.canvas, btn.label, btn.bgColor, btn.textColor, true);
        btn.texture.needsUpdate = true;
        btn.sprite.scale.set(0.14, 0.052, 1);
      }
      this._hoveredButton = newHovered;
    }

    return hitId;
  }

  /**
   * Fire the callback for a button ID.
   */
  fireHudButton(id) {
    if (id === '__close__' && this.onCloseRequest) {
      this.onCloseRequest();
      return;
    }
    const btn = this._hudButtons[id];
    if (btn && btn.callback) btn.callback();
  }

  _createCloseButton() {
    if (this._closeButton || !this.scene) return;

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    ctx.beginPath();
    ctx.arc(64, 64, 56, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 71, 87, 0.85)';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(40, 40);
    ctx.lineTo(88, 88);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(88, 40);
    ctx.lineTo(40, 88);
    ctx.stroke();

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;

    const mat = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
    this._closeButton = new THREE.Sprite(mat);
    this._closeButton.scale.set(0.08, 0.08, 1);
    this._closeButton.renderOrder = 1000;
    this._closeButton.frustumCulled = false;
    this.scene.add(this._closeButton);
  }

  _disposeCloseButton() {
    if (this._closeButton) {
      if (this.scene) this.scene.remove(this._closeButton);
      this._closeButton.material.map?.dispose();
      this._closeButton.material.dispose();
      this._closeButton = null;
    }
  }

  _disposeHudButtons() {
    for (const id of Object.keys(this._hudButtons)) {
      this.removeHudButton(id);
    }
  }

  // ── 3D Status Text ──────────────────────────────────────────────────

  /**
   * Show a 3D status message that floats above center of view.
   * @param {string} text — message to display (empty string hides it)
   */
  showStatus(text) {
    if (!this.scene) return;

    if (!text) {
      this.hideStatus();
      return;
    }

    if (!this._statusSprite) {
      this._statusCanvas = document.createElement('canvas');
      this._statusCanvas.width = 768;
      this._statusCanvas.height = 160;
      this._statusTexture = new THREE.CanvasTexture(this._statusCanvas);
      this._statusTexture.minFilter = THREE.LinearFilter;
      this._statusTexture.generateMipmaps = false;
      const mat = new THREE.SpriteMaterial({ map: this._statusTexture, depthTest: false, transparent: true });
      this._statusSprite = new THREE.Sprite(mat);
      this._statusSprite.renderOrder = 1001;
      this._statusSprite.frustumCulled = false;
      this._statusSprite.scale.set(0.35, 0.075, 1);
      this.scene.add(this._statusSprite);
    }

    const ctx = this._statusCanvas.getContext('2d');
    ctx.clearRect(0, 0, 768, 160);
    ctx.beginPath();
    ctx.roundRect(6, 6, 756, 148, 16);
    ctx.fillStyle = 'rgba(0, 184, 212, 0.9)';
    ctx.fill();
    ctx.font = 'bold 52px monospace';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 384, 80);
    this._statusTexture.needsUpdate = true;
    this._statusSprite.visible = true;
  }

  hideStatus() {
    if (this._statusSprite) this._statusSprite.visible = false;
  }

  /**
   * Position the status text above center of view.
   */
  updateStatusPosition(camera) {
    if (!camera || !this._statusSprite || !this._statusSprite.visible) return;
    const fwd = new THREE.Vector3(0, 0, -0.5);
    const up = new THREE.Vector3(0, 0.12, 0);
    fwd.applyQuaternion(camera.quaternion);
    up.applyQuaternion(camera.quaternion);
    this._statusSprite.position.copy(camera.position.clone().add(fwd).add(up));
  }

  _disposeStatus() {
    if (this._statusSprite) {
      this.scene?.remove(this._statusSprite);
      this._statusSprite.material.dispose();
      this._statusTexture?.dispose();
      this._statusSprite = null;
      this._statusCanvas = null;
      this._statusTexture = null;
    }
  }

  // ── Point Markers ──────────────────────────────────────────────────

  /**
   * Add a visible sphere marker at a world position.
   * @param {THREE.Vector3} position
   */
  addPointMarker(position) {
    if (!this.scene) return;
    const geo = new THREE.SphereGeometry(0.03, 12, 12);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x00B8D4,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    const marker = new THREE.Mesh(geo, mat);
    marker.position.copy(position);
    marker.renderOrder = 997;
    this.scene.add(marker);
    this._pointMarkers.push(marker);
  }

  /**
   * Remove all point markers.
   */
  clearPointMarkers() {
    for (const m of this._pointMarkers) {
      this.scene?.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    this._pointMarkers = [];
  }

  // ── Depth Label Methods ─────────────────────────────────────────────

  /**
   * Create or get a depth label sprite for the given hand.
   * @param {string} hand — 'left' or 'right'
   */
  _ensureDepthLabel(hand) {
    if (!this.scene) return;
    if (this._depthLabels[hand]) return;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;

    const spriteMat = new THREE.SpriteMaterial({
      map: texture,
      depthTest: false,
      transparent: true,
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.renderOrder = 999;
    sprite.frustumCulled = false;
    sprite.visible = false;
    this.scene.add(sprite);

    this._depthLabels[hand] = { sprite, canvas, texture };
  }

  /**
   * Update the depth label text and position for a hand.
   * @param {string} hand
   * @param {THREE.Vector3} position — world position of the cursor dot
   * @param {number} depth — current depth in meters
   */
  _updateDepthLabel(hand, position, depth) {
    this._ensureDepthLabel(hand);
    const label = this._depthLabels[hand];
    if (!label) return;

    const { canvas, texture, sprite } = label;
    const ctx = canvas.getContext('2d');

    // Clear
    ctx.clearRect(0, 0, 256, 128);

    // Background — rounded rect
    ctx.fillStyle = 'rgba(10, 10, 15, 0.75)';
    ctx.beginPath();
    ctx.roundRect(8, 8, 240, 112, 12);
    ctx.fill();

    // Border
    ctx.strokeStyle = 'rgba(0, 229, 160, 0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Text
    ctx.font = 'bold 48px monospace';
    ctx.fillStyle = '#00E5A0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${depth.toFixed(2)}m`, 128, 64);

    texture.needsUpdate = true;

    // Position slightly above cursor dot
    sprite.position.copy(position);
    sprite.position.y += 0.05;

    // Scale with distance so label stays readable at range
    const s = Math.max(0.1, depth * 0.04);
    sprite.scale.set(s, s * 0.5, 1);
    sprite.visible = true;
  }

  /**
   * Hide the depth label for a hand.
   * @param {string} hand
   */
  _hideDepthLabel(hand) {
    if (this._depthLabels[hand]) {
      this._depthLabels[hand].sprite.visible = false;
    }
  }

  /**
   * Dispose all depth label sprites and textures.
   */
  _disposeDepthLabels() {
    for (const hand of ['left', 'right']) {
      const label = this._depthLabels[hand];
      if (label) {
        if (this.scene) this.scene.remove(label.sprite);
        label.sprite.material.dispose();
        label.texture.dispose();
      }
    }
    this._depthLabels = {};
  }

  // ── Corner Handle Methods ──────────────────────────────────────────

  /**
   * Create 4 corner handle sphere meshes and add them to the scene.
   * @private
   */
  _createHandles() {
    const cornerNames = ['tl', 'tr', 'bl', 'br'];
    // Larger handles (0.05m radius = ~4" diameter) for easier grabbing in VR
    const handleGeo = new THREE.SphereGeometry(0.05, 12, 12);
    // Use MeshBasicMaterial — self-illuminated, no lighting needed, always visible
    const handleMat = new THREE.MeshBasicMaterial({
      color: 0x00E5A0,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });

    this.handles = [];
    for (const name of cornerNames) {
      const handle = new THREE.Mesh(handleGeo, handleMat);
      handle.userData.corner = name;
      this.scene.add(handle);
      this.handles.push(handle);
    }
  }

  /**
   * Dispose of all corner handle meshes.
   * @private
   */
  _disposeHandles() {
    for (const handle of this.handles) {
      if (this.scene) this.scene.remove(handle);
      handle.geometry.dispose();
      handle.material.dispose();
    }
    this.handles = [];
  }

  /**
   * Recalculate handle positions based on current mesh transform and image dimensions.
   */
  updateHandlePositions() {
    if (!this.mesh || this.handles.length !== 4) return;

    const halfW = (this.imageWidth * this.mesh.scale.x) / 2;
    const halfH = (this.imageHeight * this.mesh.scale.y) / 2;

    const localCorners = {
      tl: new THREE.Vector3(-halfW, +halfH, 0),
      tr: new THREE.Vector3(+halfW, +halfH, 0),
      bl: new THREE.Vector3(-halfW, -halfH, 0),
      br: new THREE.Vector3(+halfW, -halfH, 0),
    };

    // Ensure mesh world matrix is up to date
    this.mesh.updateMatrixWorld(true);

    for (const handle of this.handles) {
      const corner = localCorners[handle.userData.corner];
      if (!corner) continue;
      const worldPos = corner.clone().applyMatrix4(this.mesh.matrixWorld);
      handle.position.copy(worldPos);
    }
  }

  /**
   * Show or hide all 4 corner handles.
   * @param {boolean} visible
   */
  setHandlesVisible(visible) {
    for (const handle of this.handles) {
      handle.visible = visible;
    }
  }

  /**
   * Highlight a specific corner handle (yellow), unhighlight others (green).
   * Pass null to unhighlight all.
   * @param {string|null} cornerName
   */
  highlightHandle(cornerName) {
    for (const handle of this.handles) {
      if (handle.userData.corner === cornerName) {
        handle.material = handle.material.clone();
        handle.material.color.set(0xFFD700); // Yellow = selected
        handle.material.opacity = 1.0;
        // Make selected handle bigger
        handle.scale.set(1.5, 1.5, 1.5);
      } else {
        handle.material = handle.material.clone();
        handle.material.color.set(0x00E5A0); // Green = default
        handle.material.opacity = 0.8;
        handle.scale.set(1, 1, 1);
      }
    }
  }

  /**
   * Resize the image by dragging a corner handle.
   * The opposite corner stays anchored; aspect ratio is maintained.
   * @param {string} cornerName — 'tl', 'tr', 'bl', 'br'
   * @param {THREE.Vector3} newWorldPosition — where the user dragged the corner to
   */
  resizeFromCorner(cornerName, newWorldPosition) {
    if (!this.mesh || this.handles.length !== 4) return;

    const oppositeMap = { tl: 'br', tr: 'bl', bl: 'tr', br: 'tl' };
    const oppName = oppositeMap[cornerName];
    if (!oppName) return;

    // Find the opposite handle's current world position
    const oppHandle = this.handles.find(h => h.userData.corner === oppName);
    if (!oppHandle) return;
    const anchoredPos = oppHandle.position.clone();

    // Calculate new center
    const newCenter = new THREE.Vector3().addVectors(anchoredPos, newWorldPosition).multiplyScalar(0.5);

    // Calculate new dimensions
    const newWidth = Math.abs(newWorldPosition.x - anchoredPos.x);
    const newHeight = Math.abs(newWorldPosition.y - anchoredPos.y);

    // Maintain aspect ratio using whichever dimension gives a larger scale
    const scaleFromW = newWidth / this.imageWidth;
    const scaleFromH = newHeight / this.imageHeight;
    let scaleFactor = Math.max(scaleFromW, scaleFromH);

    // Enforce minimum scale — image can never shrink below 0.1m width
    const minScale = 0.1 / this.imageWidth;
    scaleFactor = Math.max(scaleFactor, minScale);

    this.mesh.scale.set(scaleFactor, scaleFactor, 1);
    this.mesh.position.set(
      newCenter.x,
      newCenter.y,
      (anchoredPos.z + newWorldPosition.z) / 2
    );

    this.updateHandlePositions();
  }

  /**
   * Find the closest handle within maxDistance of a ray.
   * @param {THREE.Vector3} rayOrigin
   * @param {THREE.Vector3} rayDirection — must be normalized
   * @param {number} maxDistance — maximum distance from ray to handle center (default 0.15m)
   * @returns {THREE.Mesh|null} the closest handle mesh, or null
   */
  getClosestHandle(rayOrigin, rayDirection, maxDistance = 0.25) {
    if (this.handles.length === 0) return null;

    let closest = null;
    let closestDist = Infinity;

    const dir = rayDirection.clone().normalize();

    for (const handle of this.handles) {
      if (!handle.visible) continue;

      // Vector from ray origin to handle position
      const toHandle = handle.position.clone().sub(rayOrigin);

      // Project onto ray direction
      const t = toHandle.dot(dir);
      if (t < 0) continue; // Handle is behind the ray origin

      // Closest point on ray to handle
      const closestPoint = rayOrigin.clone().add(dir.clone().multiplyScalar(t));
      const dist = closestPoint.distanceTo(handle.position);

      if (dist < maxDistance && dist < closestDist) {
        closestDist = dist;
        closest = handle;
      }
    }

    return closest;
  }

  /**
   * Place the image so it fills the rectangle defined by two world points.
   * Automatically determines top-left and bottom-right based on Y values.
   * @param {THREE.Vector3} point1 — first corner point
   * @param {THREE.Vector3} point2 — second corner point
   */
  placeFromTwoPoints(point1, point2) {
    if (!this.mesh) return;

    // Determine top-left and bottom-right based on Y values
    // Higher Y = top, lower Y = bottom
    let topLeft, bottomRight;
    if (point1.y >= point2.y) {
      topLeft = new THREE.Vector3(
        Math.min(point1.x, point2.x),
        point1.y,
        (point1.z + point2.z) / 2
      );
      bottomRight = new THREE.Vector3(
        Math.max(point1.x, point2.x),
        point2.y,
        (point1.z + point2.z) / 2
      );
    } else {
      topLeft = new THREE.Vector3(
        Math.min(point1.x, point2.x),
        point2.y,
        (point1.z + point2.z) / 2
      );
      bottomRight = new THREE.Vector3(
        Math.max(point1.x, point2.x),
        point1.y,
        (point1.z + point2.z) / 2
      );
    }

    // Calculate center
    const center = new THREE.Vector3().addVectors(topLeft, bottomRight).multiplyScalar(0.5);

    // Calculate dimensions
    const spanWidth = Math.abs(bottomRight.x - topLeft.x);
    const spanHeight = Math.abs(topLeft.y - bottomRight.y);

    // Calculate scale to fit, maintaining aspect ratio
    const scaleFromW = spanWidth / this.imageWidth;
    const scaleFromH = spanHeight / this.imageHeight;
    let scaleFactor = Math.max(scaleFromW, scaleFromH);

    // Enforce minimum scale
    const minScale = 0.1 / this.imageWidth;
    scaleFactor = Math.max(scaleFactor, minScale);

    if (scaleFactor <= 0) return;

    this.mesh.scale.set(scaleFactor, scaleFactor, 1);
    this.mesh.position.copy(center);
    this.mesh.rotation.y = 0; // Reset rotation for two-point placement

    this.updateHandlePositions();
  }
}
