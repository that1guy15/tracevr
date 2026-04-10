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
    this._disposeRays();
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
   * @param {number} maxLength — max ray length in meters (default 5)
   */
  updateRay(hand, origin, direction, maxLength = 5) {
    this._ensureRay(hand);
    const ray = this._rays[hand];
    const cursor = this._cursors[hand];
    if (!ray || !cursor) return;

    ray.visible = true;
    cursor.visible = true;

    // End point of ray
    const end = origin.clone().add(direction.clone().multiplyScalar(maxLength));

    // Check if ray is near any handle — shorten ray to handle distance
    let hitHandle = null;
    let hitDist = maxLength;

    if (this.handles.length > 0) {
      const dir = direction.clone().normalize();
      for (const handle of this.handles) {
        if (!handle.visible) continue;
        const toHandle = handle.position.clone().sub(origin);
        const t = toHandle.dot(dir);
        if (t < 0 || t > maxLength) continue;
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
      // Ray ends at the handle
      positions[3] = hitHandle.position.x;
      positions[4] = hitHandle.position.y;
      positions[5] = hitHandle.position.z;
      cursor.position.copy(hitHandle.position);

      // Change cursor and ray color to yellow when hovering a handle
      ray.material.color.set(0xFFD700);
      ray.material.opacity = 0.9;
      cursor.material.color.set(0xFFD700);
      cursor.scale.set(2, 2, 2); // Bigger cursor on handle
    } else {
      positions[3] = end.x;
      positions[4] = end.y;
      positions[5] = end.z;
      cursor.position.copy(end);

      // Default green color
      ray.material.color.set(0x00E5A0);
      ray.material.opacity = 0.6;
      cursor.material.color.set(0x00E5A0);
      cursor.scale.set(1, 1, 1);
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
