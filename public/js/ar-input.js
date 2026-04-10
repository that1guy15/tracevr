// ar-input.js — Quest controller input handling for AR image transforms
// Primary interaction: grab-to-move (point + trigger = drag in 3D space)
// Secondary: thumbstick for fine-tuning

import * as THREE from '../lib/three.module.js';

// Quest controller button indices
const TRIGGER = 0;
const GRIP = 1;
const THUMBSTICK = 3;
const X_OR_A = 4;
const Y_OR_B = 5;

// Thumbstick axis indices
const THUMBSTICK_X = 2;
const THUMBSTICK_Y = 3;

// Dead zone threshold
const DEAD_ZONE = 0.20;

// Play space bounds (meters)
const BOUNDS = {
  minY: 0.0, maxY: 4.0,
  minXZ: -10, maxXZ: 10,
  minZ: -15, maxZ: 2,
};

// Fine-tune speeds for thumbstick (secondary control)
const SPEED_FINE = 0.5;    // m/s when trigger held
const SPEED_NORMAL = 1.5;  // m/s normal stick
const SPEED_ROTATION = Math.PI / 2;
const SPEED_SCALE = 0.5;
const SPEED_DEPTH = 2.0;

const OPACITY_STEPS = [25, 50, 75, 100];
const MAX_UNDO = 10;

function applyDeadZone(value) {
  const abs = Math.abs(value);
  if (abs <= DEAD_ZONE) return 0;
  const sign = value > 0 ? 1 : -1;
  return sign * (abs - DEAD_ZONE) / (1 - DEAD_ZONE);
}

function clampPosition(x, y, z) {
  return {
    x: Math.max(BOUNDS.minXZ, Math.min(BOUNDS.maxXZ, x)),
    y: Math.max(BOUNDS.minY, Math.min(BOUNDS.maxY, y)),
    z: Math.max(BOUNDS.minZ, Math.min(BOUNDS.maxZ, z)),
  };
}

export class InputManager {
  constructor(arRenderer) {
    this.ar = arRenderer;

    this._prevButtons = { left: {}, right: {} };
    this._fineModeActive = false;
    this._undoStack = [];
    this._activeInputs = {
      leftStick: false,
      rightStickX: false,
      rightStickY: false,
      rightScale: false,
    };
    this._opacityIndex = 3;

    // ─── Grab state ──────────────────────────
    this._grabbing = false;         // Currently dragging?
    this._grabHand = null;          // Which hand started the grab
    this._grabOffset = new THREE.Vector3(); // Offset from controller to image at grab start
    this._grabStartPos = null;      // Controller position when grab started
    this._dragCorner = null;        // Which corner is being dragged, or null

    // ─── Two-point placement state ──────────
    this._placementMode = false;
    this._placementPoint1 = null;   // THREE.Vector3 or null
    this.onPlacementComplete = null; // callback
    this.onPlacementStep = null;    // callback(stepNumber)

    // Event callbacks
    this.onPin = null;
    this.onOpacityChange = null;
    this.onOutlineToggle = null;
    this.onUndo = null;
    this.onSettingsToggle = null;
    this.onFineMode = null;
  }

  _pushUndo() {
    const pos = this.ar.getPosition();
    this._undoStack.push({
      position: { x: pos.x, y: pos.y, z: pos.z },
      rotation: this.ar.getRotation(),
      scale: this.ar.getScale(),
    });
    if (this._undoStack.length > MAX_UNDO) this._undoStack.shift();
  }

  _popUndo() {
    if (this._undoStack.length === 0) return;
    const s = this._undoStack.pop();
    this.ar.setPosition(s.position.x, s.position.y, s.position.z);
    this.ar.setRotation(s.rotation);
    this.ar.setScale(s.scale);
  }

  _justPressed(hand, index, currentPressed) {
    const prev = this._prevButtons[hand][index] || false;
    return currentPressed && !prev;
  }

  _justReleased(hand, index, currentPressed) {
    const prev = this._prevButtons[hand][index] || false;
    return !currentPressed && prev;
  }

  /**
   * Get controller world position from XRFrame.
   */
  _getControllerPosition(source, frame, refSpace) {
    if (!source.gripSpace) return null;
    const pose = frame.getPose(source.gripSpace, refSpace);
    if (!pose) return null;
    const p = pose.transform.position;
    return new THREE.Vector3(p.x, p.y, p.z);
  }

  /**
   * Get controller ray (origin + direction) from the target ray space.
   * Returns { origin: THREE.Vector3, direction: THREE.Vector3 } or null.
   */
  _getControllerRay(source, frame, refSpace) {
    if (!source.targetRaySpace) return null;
    const pose = frame.getPose(source.targetRaySpace, refSpace);
    if (!pose) return null;
    const p = pose.transform.position;
    const q = pose.transform.orientation;
    const origin = new THREE.Vector3(p.x, p.y, p.z);
    const quat = new THREE.Quaternion(q.x, q.y, q.z, q.w);
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(quat);
    return { origin, direction };
  }

  /**
   * Enter two-point placement mode.
   * First trigger press sets point 1, second trigger press sets point 2 and places.
   */
  startPlacementMode() {
    this._placementMode = true;
    this._placementPoint1 = null;
    if (this.ar.setHandlesVisible) this.ar.setHandlesVisible(false);
  }

  /**
   * Cancel placement mode without placing.
   */
  cancelPlacementMode() {
    this._placementMode = false;
    this._placementPoint1 = null;
  }

  update(session, frame, refSpace, deltaTime) {
    if (!this.ar.mesh) return;
    const dt = Math.min(deltaTime, 0.1);
    const inputSources = session.inputSources;
    if (!inputSources) return;

    let fineModeThisFrame = false;

    for (const source of inputSources) {
      if (!source.gamepad || !source.handedness) continue;
      const hand = source.handedness;
      if (hand !== 'left' && hand !== 'right') continue;

      const gp = source.gamepad;
      const buttons = gp.buttons;
      const axes = gp.axes;

      const stickX = applyDeadZone(axes[THUMBSTICK_X] || 0);
      const stickY = applyDeadZone(axes[THUMBSTICK_Y] || 0);

      const triggerPressed = buttons[TRIGGER]?.pressed || false;
      const gripPressed = buttons[GRIP]?.pressed || false;
      const xOrAPressed = buttons[X_OR_A]?.pressed || false;
      const yOrBPressed = buttons[Y_OR_B]?.pressed || false;

      // ─── TWO-POINT PLACEMENT MODE ───
      if (this._placementMode) {
        if (this._justPressed(hand, TRIGGER, triggerPressed)) {
          const controllerPos = this._getControllerPosition(source, frame, refSpace);
          if (controllerPos) {
            if (!this._placementPoint1) {
              this._placementPoint1 = controllerPos.clone();
              if (this.onPlacementStep) this.onPlacementStep(1);
            } else {
              if (this.ar.placeFromTwoPoints) {
                this.ar.placeFromTwoPoints(this._placementPoint1, controllerPos);
              }
              this._placementMode = false;
              this._placementPoint1 = null;
              if (this.ar.setHandlesVisible) this.ar.setHandlesVisible(true);
              if (this.onPlacementComplete) this.onPlacementComplete();
            }
          }
        }
      }

      // ─── GRAB-TO-MOVE / CORNER DRAG (either controller trigger) ───
      if (!this.ar.pinned && !this._placementMode) {
        this._handleGrab(hand, triggerPressed, source, frame, refSpace);
      }

      if (hand === 'left') {
        this._processLeft(stickX, stickY, triggerPressed, gripPressed, xOrAPressed, yOrBPressed, dt, frame, refSpace);
        if (triggerPressed && !this._grabbing) fineModeThisFrame = true;
      } else if (hand === 'right') {
        this._processRight(stickX, stickY, triggerPressed, gripPressed, xOrAPressed, yOrBPressed, dt, frame, refSpace);
      }

      this._prevButtons[hand][TRIGGER] = triggerPressed;
      this._prevButtons[hand][GRIP] = gripPressed;
      this._prevButtons[hand][X_OR_A] = xOrAPressed;
      this._prevButtons[hand][Y_OR_B] = yOrBPressed;
    }

    if (fineModeThisFrame !== this._fineModeActive) {
      this._fineModeActive = fineModeThisFrame;
      if (this.onFineMode) this.onFineMode(this._fineModeActive);
    }
  }

  /**
   * Handle grab-to-move or corner-drag: hold trigger on either controller to
   * grab the image center (move) or a corner handle (resize).
   */
  _handleGrab(hand, triggerPressed, source, frame, refSpace) {
    const controllerPos = this._getControllerPosition(source, frame, refSpace);
    if (!controllerPos) return;

    // Start grab
    if (this._justPressed(hand, TRIGGER, triggerPressed) && !this._grabbing) {
      // Check for corner handle hit first
      const ray = this._getControllerRay(source, frame, refSpace);
      if (ray && this.ar.getClosestHandle) {
        const handle = this.ar.getClosestHandle(ray.origin, ray.direction);
        if (handle) {
          // Corner drag mode
          this._grabbing = true;
          this._grabHand = hand;
          this._dragCorner = handle.userData.corner;
          this._pushUndo();
          return;
        }
      }

      // Center drag mode (existing behavior)
      this._grabbing = true;
      this._grabHand = hand;
      this._dragCorner = null;
      this._pushUndo();

      // Calculate offset: image position - controller position
      const imagePos = this.ar.getPosition();
      this._grabOffset.set(
        imagePos.x - controllerPos.x,
        imagePos.y - controllerPos.y,
        imagePos.z - controllerPos.z
      );
      this._grabStartPos = controllerPos.clone();
    }

    // Continue grab
    if (this._grabbing && this._grabHand === hand && triggerPressed) {
      if (this._dragCorner) {
        // Corner drag mode — resize from corner
        if (this.ar.resizeFromCorner) {
          this.ar.resizeFromCorner(this._dragCorner, controllerPos);
        }
      } else {
        // Center drag mode — move image to follow controller
        const newPos = clampPosition(
          controllerPos.x + this._grabOffset.x,
          controllerPos.y + this._grabOffset.y,
          controllerPos.z + this._grabOffset.z
        );
        this.ar.setPosition(newPos.x, newPos.y, newPos.z);
      }
    }

    // End grab
    if (this._grabbing && this._grabHand === hand && this._justReleased(hand, TRIGGER, triggerPressed)) {
      if (this._dragCorner && this.ar.updateHandlePositions) {
        this.ar.updateHandlePositions();
      }
      this._grabbing = false;
      this._grabHand = null;
      this._dragCorner = null;
    }
  }

  _processLeft(stickX, stickY, triggerPressed, gripPressed, xPressed, yPressed, dt, frame, refSpace) {
    const isPinned = this.ar.pinned;

    // X Button: Toggle outline
    if (this._justPressed('left', X_OR_A, xPressed)) {
      if (this.onOutlineToggle) this.onOutlineToggle();
    }

    // Y Button: Cycle opacity
    if (this._justPressed('left', Y_OR_B, yPressed)) {
      this._opacityIndex = (this._opacityIndex + 1) % OPACITY_STEPS.length;
      const newOpacity = OPACITY_STEPS[this._opacityIndex];
      this.ar.setOpacity(newOpacity / 100);
      if (this.onOpacityChange) this.onOpacityChange(newOpacity);
    }

    if (isPinned) return;

    // Grip: Emergency reset to default position/scale (always works)
    if (this._justPressed('left', GRIP, gripPressed)) {
      this._pushUndo();
      if (this.ar.resetToDefault) {
        this.ar.resetToDefault();
      } else {
        const xrCamera = this.ar.renderer?.xr?.getCamera?.();
        this.ar.resetPosition(xrCamera || this.ar.camera);
      }
    }

    // Thumbstick: Fine-tune position (secondary to grab-to-move)
    // Only apply if NOT currently grabbing
    if (this._grabbing) return;

    const leftStickActive = stickX !== 0 || stickY !== 0;
    if (leftStickActive) {
      if (!this._activeInputs.leftStick) {
        this._pushUndo();
        this._activeInputs.leftStick = true;
      }
      const speed = triggerPressed ? SPEED_FINE : SPEED_NORMAL;
      const pos = this.ar.getPosition();

      // FIXED directions:
      // Stick right (+X) = image moves right (+X in world) ✓
      // Stick up/forward (-Y axis) = image moves UP (+Y in world)
      const dx = stickX * speed * dt;
      const dy = -stickY * speed * dt;

      const clamped = clampPosition(pos.x + dx, pos.y + dy, pos.z);
      this.ar.setPosition(clamped.x, clamped.y, clamped.z);
    } else {
      this._activeInputs.leftStick = false;
    }
  }

  _processRight(stickX, stickY, triggerPressed, gripPressed, aPressed, bPressed, dt, frame, refSpace) {
    const isPinned = this.ar.pinned;

    // A Button: Undo
    if (this._justPressed('right', X_OR_A, aPressed)) {
      this._popUndo();
      if (this.onUndo) this.onUndo();
    }

    // B Button: Toggle settings
    if (this._justPressed('right', Y_OR_B, bPressed)) {
      if (this.onSettingsToggle) this.onSettingsToggle();
    }

    // Grip (press): Pin/Unpin (moved from trigger to grip since trigger is now grab)
    if (this._justPressed('right', GRIP, gripPressed) && !this._grabbing) {
      const newPinned = !this.ar.pinned;
      this.ar.setPinned(newPinned);
      if (this.ar.setHandlesVisible) {
        this.ar.setHandlesVisible(!newPinned);
      }
      if (this.onPin) this.onPin(newPinned);
    }

    if (isPinned) return;
    if (this._grabbing) return;

    // Thumbstick X: Rotate yaw
    // FIXED: stick right (+X) = rotate clockwise (negative yaw for natural feel)
    if (stickX !== 0) {
      if (!this._activeInputs.rightStickX) {
        this._pushUndo();
        this._activeInputs.rightStickX = true;
      }
      const currentRotation = this.ar.getRotation();
      const dr = -stickX * SPEED_ROTATION * dt;
      this.ar.setRotation(currentRotation + dr);
    } else {
      this._activeInputs.rightStickX = false;
    }

    // Thumbstick Y: Push/pull depth
    // FIXED: stick forward (-Y) = push image away (-Z in world)
    if (stickY !== 0) {
      if (!this._activeInputs.rightStickY) {
        this._pushUndo();
        this._activeInputs.rightStickY = true;
      }
      const pos = this.ar.getPosition();
      const dz = stickY * SPEED_DEPTH * dt;
      const clamped = clampPosition(pos.x, pos.y, pos.z + dz);
      this.ar.setPosition(clamped.x, clamped.y, clamped.z);
    } else {
      this._activeInputs.rightStickY = false;
    }
  }
}
