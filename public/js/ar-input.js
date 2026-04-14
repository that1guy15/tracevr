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

const DEAD_ZONE = 0.15;

const BOUNDS = {
  minY: 0.0, maxY: 4.0,
  minXZ: -10, maxXZ: 10,
  minZ: -15, maxZ: 2,
};

const SPEED_NORMAL = 2.0;
const SPEED_FINE = 0.5;
const SPEED_ROTATION = Math.PI / 2;
const SPEED_DEPTH = 3.0;
const SPEED_SCALE = 0.5;

const CURSOR_DEPTH_MIN = 0.2;
const CURSOR_DEPTH_MAX = 10.0;
const CURSOR_DEPTH_DEFAULT = 2.0;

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
      imageDepth: false,
    };
    this._opacityIndex = 3;

    // ─── Grab state (VR-native: grip to grab, drag, resize) ────
    this._grips = { left: false, right: false };  // current grip state per hand
    this._grabMode = null;          // 'move' | 'corner' | 'pinch' | null
    this._grabHand = null;          // hand that initiated grab
    this._grabOffset = new THREE.Vector3();
    this._grabCorner = null;        // corner name if dragging a corner handle
    this._pinchStartDist = 0;       // distance between hands at pinch start
    this._pinchStartScale = 1;      // image scale at pinch start
    this._handPositions = { left: null, right: null };

    // ─── Depth cursor state ─────────────────────────────
    this._cursorDepth = CURSOR_DEPTH_DEFAULT;

    // ─── Canvas locked state ─────────────────
    this._canvasLocked = false;

    // Event callbacks
    this.onPin = null;
    this.onOpacityChange = null;
    this.onOutlineToggle = null;
    this.onUndo = null;
    this.onSettingsToggle = null;
    this.onFineMode = null;
    this.onCornerSelected = null;   // (cornerName: string|null) => void
    this.onCornerPlaced = null;     // () => void
    this.onDepthChange = null;      // (depth: number) => void
    this.onCanvasSet = null;        // (point1, point2) => void — final lock
    this.onCanvasStep = null;       // (step: number) => void — corner 1 placed
    this.onCanvasPreview = null;    // (point1, currentPos) => void — live preview while dragging
    this.onCanvasShaped = null;     // (point1, point2) => void — shape drawn, waiting confirm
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
   * Compute the 3D world position along a ray at the current cursor depth.
   * @param {{ origin: THREE.Vector3, direction: THREE.Vector3 }|null} ray
   * @returns {THREE.Vector3|null}
   */
  _getCursorPosition(ray) {
    if (!ray) return null;
    const dir = ray.direction.clone().normalize();
    return ray.origin.clone().add(dir.multiplyScalar(this._cursorDepth));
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

  startCanvasLockMode() {
    this.deselectCorner();
    this._canvasLockMode = true;
    this._canvasPoint1 = null;
  }

  cancelCanvasLockMode() {
    this._canvasLockMode = false;
    this._canvasPoint1 = null;
    this._canvasPoint2 = null;
    this._canvasDragging = false;
    this._canvasConfirmed = false;
  }

  confirmCanvas() {
    if (this._canvasPoint1 && this._canvasPoint2) {
      if (this.onCanvasSet) this.onCanvasSet(this._canvasPoint1, this._canvasPoint2);
      this._canvasLockMode = false;
      this._canvasPoint1 = null;
      this._canvasPoint2 = null;
      this._canvasConfirmed = false;
      this._canvasLocked = true;
    }
  }

  releaseCanvas() {
    this._canvasLocked = false;
    if (this.ar.releaseCanvas) this.ar.releaseCanvas();
  }

  // ─── Main update loop ──────────────────────────────────
  update(session, frame, refSpace, deltaTime) {
    if (!this.ar.mesh) return;
    const dt = Math.min(deltaTime, 0.1);
    const inputSources = session.inputSources;
    if (!inputSources) return;

    // Collect both hands' data first (needed for two-hand pinch)
    const hands = {};
    for (const source of inputSources) {
      if (!source.gamepad || !source.handedness) continue;
      const hand = source.handedness;
      if (hand !== 'left' && hand !== 'right') continue;

      const gp = source.gamepad;
      const buttons = gp.buttons;
      const axes = gp.axes;

      hands[hand] = {
        source, gp, buttons, axes,
        stickX: applyDeadZone(axes[THUMBSTICK_X] || 0),
        stickY: applyDeadZone(axes[THUMBSTICK_Y] || 0),
        triggerPressed: buttons[TRIGGER]?.pressed || false,
        gripPressed: buttons[GRIP]?.pressed || false,
        xOrAPressed: buttons[X_OR_A]?.pressed || false,
        yOrBPressed: buttons[Y_OR_B]?.pressed || false,
        ray: this._getControllerRay(source, frame, refSpace),
        controllerPos: this._getControllerPosition(source, frame, refSpace),
      };
    }

    // Update laser rays
    for (const [hand, h] of Object.entries(hands)) {
      if (h.ray && this.ar.updateRay) {
        this.ar.updateRay(hand, h.ray.origin, h.ray.direction, this._cursorDepth);
      }
      this._handPositions[hand] = h.controllerPos;
      this._grips[hand] = h.gripPressed;
    }

    // ─── HUD BUTTONS: Either hand trigger can press them ───
    let hudButtonFired = false;
    for (const [hand, h] of Object.entries(hands)) {
      if (this._justPressed(hand, TRIGGER, h.triggerPressed) && h.ray) {
        const hitBtn = this.ar.checkHudButtonHit?.(h.ray.origin, h.ray.direction);
        if (hitBtn) {
          this.ar.fireHudButton(hitBtn);
          hudButtonFired = true;
          break;
        }
      }
    }

    // ─── CANVAS LOCKED: only allow buttons and HUD ───
    if (this._canvasLocked) {
      for (const [hand, h] of Object.entries(hands)) {
        if (hand === 'left') this._processLeftButtons(h.xOrAPressed, h.yOrBPressed);
        if (hand === 'right') this._processRightButtons(h.xOrAPressed, h.yOrBPressed, h.gripPressed);
        this._prevButtons[hand][TRIGGER] = h.triggerPressed;
        this._prevButtons[hand][GRIP] = h.gripPressed;
        this._prevButtons[hand][X_OR_A] = h.xOrAPressed;
        this._prevButtons[hand][Y_OR_B] = h.yOrBPressed;
      }
      return;
    }

    // ─── VR-NATIVE GRAB SYSTEM ───
    if (!this.ar.pinned && !hudButtonFired) {
      this._processGrabs(hands, dt);
    }

    // ─── Per-hand processing ───
    for (const [hand, h] of Object.entries(hands)) {
      // Left trigger = fine mode
      if (hand === 'left') {
        const wasFine = this._fineModeActive;
        this._fineModeActive = h.triggerPressed;
        if (wasFine !== this._fineModeActive && this.onFineMode) {
          this.onFineMode(this._fineModeActive);
        }
      }

      // Buttons
      if (hand === 'left') this._processLeftButtons(h.xOrAPressed, h.yOrBPressed);
      if (hand === 'right') this._processRightButtons(h.xOrAPressed, h.yOrBPressed, h.gripPressed);

      // Thumbsticks (when not grabbing)
      if (!this._grabMode && !this.ar.pinned) {
        if (hand === 'left') {
          this._processLeftStick(h.stickX, h.stickY, dt);
        } else {
          this._processRightStick(h.stickX, dt);
          this._processImageDepth(h.stickY, dt);
        }
      }

      this._prevButtons[hand][TRIGGER] = h.triggerPressed;
      this._prevButtons[hand][GRIP] = h.gripPressed;
      this._prevButtons[hand][X_OR_A] = h.xOrAPressed;
      this._prevButtons[hand][Y_OR_B] = h.yOrBPressed;
    }
  }

  // ─── VR-NATIVE GRAB SYSTEM ─────────────────────────────
  _processGrabs(hands, dt) {
    const leftGrip = hands.left?.gripPressed || false;
    const rightGrip = hands.right?.gripPressed || false;
    const leftPos = hands.left?.controllerPos;
    const rightPos = hands.right?.controllerPos;
    const rightRay = hands.right?.ray;
    const leftRay = hands.left?.ray;

    const bothGrip = leftGrip && rightGrip;
    const bothPos = leftPos && rightPos;

    // ─── UPGRADE: if already moving and second hand grips, switch to pinch ───
    if (this._grabMode === 'move' && bothGrip && bothPos) {
      this._grabMode = 'pinch';
      this._pinchStartDist = leftPos.distanceTo(rightPos);
      this._pinchStartScale = this.ar.getScale();
      return;
    }

    // ─── CONTINUE existing grab ───
    if (this._grabMode === 'pinch') {
      if (bothGrip && bothPos) {
        const currentDist = leftPos.distanceTo(rightPos);
        const ratio = currentDist / Math.max(this._pinchStartDist, 0.01);
        const newScale = Math.max(0.05, Math.min(5.0, this._pinchStartScale * ratio));
        this.ar.setScale(newScale);
      } else {
        this._grabMode = null;
      }
      return;
    }

    if (this._grabMode === 'corner') {
      if (rightGrip) {
        // Drag corner to where the laser POINTS (cursor position), not hand position
        const cursorPos = this._getCursorPosition(rightRay);
        if (cursorPos && this.ar.resizeFromCorner) {
          this.ar.resizeFromCorner(this._grabCorner, cursorPos);
        }
      } else {
        if (this.ar.highlightHandle) this.ar.highlightHandle(null);
        this._grabMode = null;
        this._grabCorner = null;
      }
      return;
    }

    if (this._grabMode === 'move') {
      const handPos = hands[this._grabHand]?.controllerPos;
      const handGrip = hands[this._grabHand]?.gripPressed;
      if (handGrip && handPos) {
        const newPos = clampPosition(
          handPos.x + this._grabOffset.x,
          handPos.y + this._grabOffset.y,
          handPos.z + this._grabOffset.z
        );
        this.ar.setPosition(newPos.x, newPos.y, newPos.z);
      } else {
        this._grabMode = null;
        this._grabHand = null;
      }
      return;
    }

    // ─── START new grab ───
    if (this._grabMode) return; // already in a mode

    // Right grip just pressed
    if (rightGrip && this._justPressed('right', GRIP, rightGrip)) {
      // Check if pointing very close to a corner handle (tight 0.08m threshold)
      if (rightRay) {
        const handle = this.ar.getClosestHandle?.(rightRay.origin, rightRay.direction, 0.08);
        if (handle) {
          this._grabMode = 'corner';
          this._grabCorner = handle.userData.corner;
          this._pushUndo();
          if (this.ar.highlightHandle) this.ar.highlightHandle(this._grabCorner);
          return;
        }
      }

      // Not near a corner — grab whole image
      if (rightPos) {
        this._grabMode = 'move';
        this._grabHand = 'right';
        this._pushUndo();
        const imagePos = this.ar.getPosition();
        this._grabOffset.set(
          imagePos.x - rightPos.x,
          imagePos.y - rightPos.y,
          imagePos.z - rightPos.z
        );
      }
      return;
    }

    // Left grip just pressed = reset position
    if (leftGrip && this._justPressed('left', GRIP, leftGrip)) {
      this._pushUndo();
      const xrCamera = this.ar.renderer?.xr?.getCamera?.();
      if (xrCamera) {
        this.ar.resetPosition(xrCamera);
      } else {
        this.ar.resetToDefault();
      }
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

  // ─── Left stick: Move image position ────────────────────
  _processLeftStick(stickX, stickY, dt) {
    const active = stickX !== 0 || stickY !== 0;
    if (active) {
      if (!this._activeInputs.leftStick) {
        this._pushUndo();
        this._activeInputs.leftStick = true;
      }
      const speed = this._fineModeActive ? SPEED_FINE : SPEED_NORMAL;
      const pos = this.ar.getPosition();
      const dx = stickX * speed * dt;
      const dy = -stickY * speed * dt;
      const clamped = clampPosition(pos.x + dx, pos.y + dy, pos.z);
      this.ar.setPosition(clamped.x, clamped.y, clamped.z);
    } else {
      this._activeInputs.leftStick = false;
    }
  }

  // ─── Right stick X: Rotate ──────────────────────────────
  _processRightStick(stickX, dt) {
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
  }

  // ─── Right stick Y: Move image in Z (when no corner selected) ──
  _processImageDepth(stickY, dt) {
    if (stickY !== 0) {
      if (!this._activeInputs.imageDepth) {
        this._pushUndo();
        this._activeInputs.imageDepth = true;
      }
      const pos = this.ar.getPosition();
      const dz = -stickY * SPEED_DEPTH * dt;
      const clamped = clampPosition(pos.x, pos.y, pos.z + dz);
      this.ar.setPosition(clamped.x, clamped.y, clamped.z);
    } else {
      this._activeInputs.imageDepth = false;
    }
  }

  // ─── Right stick Y: Depth cursor (when corner selected) ──
  _processDepthStick(stickY, dt) {
    if (stickY !== 0) {
      // Forward push (negative stickY in WebXR) increases depth (cursor farther)
      this._cursorDepth += -stickY * SPEED_DEPTH * dt;
      this._cursorDepth = Math.max(CURSOR_DEPTH_MIN, Math.min(CURSOR_DEPTH_MAX, this._cursorDepth));
      if (this.onDepthChange) this.onDepthChange(this._cursorDepth);
    }
  }
}
