// ar-input.js — Quest controller input handling for AR image transforms
//
// Interaction model:
//   TRIGGER = Corner select/place (click corner dot, then click destination)
//   GRIP    = Grab and move whole image (hold to drag)
//   Sticks  = Fine-tune position, rotation, depth

import * as THREE from '../lib/three.module.js';

const TRIGGER = 0;
const GRIP = 1;
const THUMBSTICK = 3;
const X_OR_A = 4;
const Y_OR_B = 5;

const THUMBSTICK_X = 2;
const THUMBSTICK_Y = 3;

const DEAD_ZONE = 0.20;

const BOUNDS = {
  minY: 0.0, maxY: 4.0,
  minXZ: -10, maxXZ: 10,
  minZ: -15, maxZ: 2,
};

const SPEED_NORMAL = 1.5;
const SPEED_FINE = 0.5;
const SPEED_ROTATION = Math.PI / 2;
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
    };
    this._opacityIndex = 3;

    // ─── Grip-grab state (hold grip to move whole image) ────
    this._gripGrabbing = false;
    this._gripGrabHand = null;
    this._gripOffset = new THREE.Vector3();

    // ─── Corner selection state (click-to-select, click-to-place) ────
    this._selectedCorner = null;  // 'tl'|'tr'|'bl'|'br' or null

    // ─── Two-point placement state ──────────
    this._placementMode = false;
    this._placementPoint1 = null;
    this.onPlacementComplete = null;
    this.onPlacementStep = null;

    // Event callbacks
    this.onPin = null;
    this.onOpacityChange = null;
    this.onOutlineToggle = null;
    this.onUndo = null;
    this.onSettingsToggle = null;
    this.onFineMode = null;
    this.onCornerSelected = null;   // (cornerName: string|null) => void
    this.onCornerPlaced = null;     // () => void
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

  _getControllerPosition(source, frame, refSpace) {
    if (!source.gripSpace) return null;
    const pose = frame.getPose(source.gripSpace, refSpace);
    if (!pose) return null;
    const p = pose.transform.position;
    return new THREE.Vector3(p.x, p.y, p.z);
  }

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
   * Deselect the currently selected corner.
   */
  deselectCorner() {
    if (this._selectedCorner && this.ar.highlightHandle) {
      this.ar.highlightHandle(null);
    }
    this._selectedCorner = null;
    if (this.onCornerSelected) this.onCornerSelected(null);
  }

  startPlacementMode() {
    this.deselectCorner();
    this._placementMode = true;
    this._placementPoint1 = null;
    if (this.ar.setHandlesVisible) this.ar.setHandlesVisible(false);
  }

  cancelPlacementMode() {
    this._placementMode = false;
    this._placementPoint1 = null;
  }

  // ─── Main update loop ──────────────────────────────────
  update(session, frame, refSpace, deltaTime) {
    if (!this.ar.mesh) return;
    const dt = Math.min(deltaTime, 0.1);
    const inputSources = session.inputSources;
    if (!inputSources) return;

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

      // ─── UPDATE LASER POINTER RAY ───
      const ray = this._getControllerRay(source, frame, refSpace);
      if (ray && this.ar.updateRay) {
        this.ar.updateRay(hand, ray.origin, ray.direction);
      }

      // ─── TWO-POINT PLACEMENT MODE ───
      if (this._placementMode) {
        if (this._justPressed(hand, TRIGGER, triggerPressed)) {
          const pos = this._getControllerPosition(source, frame, refSpace);
          if (pos) {
            if (!this._placementPoint1) {
              this._placementPoint1 = pos.clone();
              if (this.onPlacementStep) this.onPlacementStep(1);
            } else {
              if (this.ar.placeFromTwoPoints) {
                this._pushUndo();
                this.ar.placeFromTwoPoints(this._placementPoint1, pos);
              }
              this._placementMode = false;
              this._placementPoint1 = null;
              if (this.ar.setHandlesVisible) this.ar.setHandlesVisible(true);
              if (this.onPlacementComplete) this.onPlacementComplete();
            }
          }
        }
        // Update button states and continue to next source
        this._prevButtons[hand][TRIGGER] = triggerPressed;
        this._prevButtons[hand][GRIP] = gripPressed;
        this._prevButtons[hand][X_OR_A] = xOrAPressed;
        this._prevButtons[hand][Y_OR_B] = yOrBPressed;
        continue;
      }

      // ─── TRIGGER: Corner select/place ───
      if (!this.ar.pinned) {
        this._handleTriggerCorner(hand, triggerPressed, source, frame, refSpace);
      }

      // ─── GRIP: Grab and move whole image ───
      if (!this.ar.pinned) {
        this._handleGripGrab(hand, gripPressed, source, frame, refSpace);
      }

      // ─── Left hand buttons ───
      if (hand === 'left') {
        this._processLeftButtons(xOrAPressed, yOrBPressed);
      }

      // ─── Right hand buttons ───
      if (hand === 'right') {
        this._processRightButtons(xOrAPressed, yOrBPressed, gripPressed);
      }

      // ─── Thumbsticks (both hands, only when not grabbing) ───
      if (!this._gripGrabbing && !this.ar.pinned) {
        if (hand === 'left') {
          this._processLeftStick(stickX, stickY, dt);
        } else {
          this._processRightStick(stickX, stickY, dt);
        }
      }

      this._prevButtons[hand][TRIGGER] = triggerPressed;
      this._prevButtons[hand][GRIP] = gripPressed;
      this._prevButtons[hand][X_OR_A] = xOrAPressed;
      this._prevButtons[hand][Y_OR_B] = yOrBPressed;
    }
  }

  // ─── TRIGGER: Corner select / place ─────────────────────
  _handleTriggerCorner(hand, triggerPressed, source, frame, refSpace) {
    if (!this._justPressed(hand, TRIGGER, triggerPressed)) return;

    const ray = this._getControllerRay(source, frame, refSpace);
    const controllerPos = this._getControllerPosition(source, frame, refSpace);
    if (!controllerPos) return;

    if (this._selectedCorner === null) {
      // No corner selected — try to select one
      if (ray && this.ar.getClosestHandle) {
        const handle = this.ar.getClosestHandle(ray.origin, ray.direction);
        if (handle) {
          this._selectedCorner = handle.userData.corner;
          // Highlight the selected corner
          if (this.ar.highlightHandle) {
            this.ar.highlightHandle(this._selectedCorner);
          }
          if (this.onCornerSelected) this.onCornerSelected(this._selectedCorner);
          return;
        }
      }
      // Clicked trigger but didn't hit a corner — do nothing
    } else {
      // A corner IS selected — place it at the controller position
      this._pushUndo();
      if (this.ar.resizeFromCorner) {
        this.ar.resizeFromCorner(this._selectedCorner, controllerPos);
      }
      // Deselect after placing
      this.deselectCorner();
      if (this.onCornerPlaced) this.onCornerPlaced();
    }
  }

  // ─── GRIP: Grab and move whole image ────────────────────
  _handleGripGrab(hand, gripPressed, source, frame, refSpace) {
    const controllerPos = this._getControllerPosition(source, frame, refSpace);
    if (!controllerPos) return;

    // Start grip-grab
    if (this._justPressed(hand, GRIP, gripPressed) && !this._gripGrabbing) {
      // Cancel any corner selection when grabbing
      this.deselectCorner();

      this._gripGrabbing = true;
      this._gripGrabHand = hand;
      this._pushUndo();

      const imagePos = this.ar.getPosition();
      this._gripOffset.set(
        imagePos.x - controllerPos.x,
        imagePos.y - controllerPos.y,
        imagePos.z - controllerPos.z
      );
    }

    // Continue grip-grab — move image
    if (this._gripGrabbing && this._gripGrabHand === hand && gripPressed) {
      const newPos = clampPosition(
        controllerPos.x + this._gripOffset.x,
        controllerPos.y + this._gripOffset.y,
        controllerPos.z + this._gripOffset.z
      );
      this.ar.setPosition(newPos.x, newPos.y, newPos.z);
    }

    // End grip-grab
    if (this._gripGrabbing && this._gripGrabHand === hand && this._justReleased(hand, GRIP, gripPressed)) {
      this._gripGrabbing = false;
      this._gripGrabHand = null;
    }
  }

  // ─── Left hand buttons (X, Y) ──────────────────────────
  _processLeftButtons(xPressed, yPressed) {
    // X: Toggle outline
    if (this._justPressed('left', X_OR_A, xPressed)) {
      if (this.onOutlineToggle) this.onOutlineToggle();
    }
    // Y: Cycle opacity
    if (this._justPressed('left', Y_OR_B, yPressed)) {
      this._opacityIndex = (this._opacityIndex + 1) % OPACITY_STEPS.length;
      const newOpacity = OPACITY_STEPS[this._opacityIndex];
      this.ar.setOpacity(newOpacity / 100);
      if (this.onOpacityChange) this.onOpacityChange(newOpacity);
    }
  }

  // ─── Right hand buttons (A, B) ─────────────────────────
  _processRightButtons(aPressed, bPressed, gripPressed) {
    // A: Undo
    if (this._justPressed('right', X_OR_A, aPressed)) {
      this._popUndo();
      this.deselectCorner();
      if (this.onUndo) this.onUndo();
    }
    // B: Toggle settings
    if (this._justPressed('right', Y_OR_B, bPressed)) {
      if (this.onSettingsToggle) this.onSettingsToggle();
    }
  }

  // ─── Left stick: Fine-tune position ────────────────────
  _processLeftStick(stickX, stickY, dt) {
    const active = stickX !== 0 || stickY !== 0;
    if (active) {
      if (!this._activeInputs.leftStick) {
        this._pushUndo();
        this._activeInputs.leftStick = true;
      }
      const pos = this.ar.getPosition();
      const dx = stickX * SPEED_NORMAL * dt;
      const dy = -stickY * SPEED_NORMAL * dt;
      const clamped = clampPosition(pos.x + dx, pos.y + dy, pos.z);
      this.ar.setPosition(clamped.x, clamped.y, clamped.z);
    } else {
      this._activeInputs.leftStick = false;
    }
  }

  // ─── Right stick: Rotate + depth ───────────────────────
  _processRightStick(stickX, stickY, dt) {
    // Rotate
    if (stickX !== 0) {
      if (!this._activeInputs.rightStickX) {
        this._pushUndo();
        this._activeInputs.rightStickX = true;
      }
      const dr = -stickX * SPEED_ROTATION * dt;
      this.ar.setRotation(this.ar.getRotation() + dr);
    } else {
      this._activeInputs.rightStickX = false;
    }

    // Depth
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
