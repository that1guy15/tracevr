// ar-input.js — Quest controller input handling for AR image transforms

import { ARRenderer } from './ar-renderer.js';

// Quest controller button indices
const TRIGGER = 0;
const GRIP = 1;
const THUMBSTICK = 3;
const X_OR_A = 4;
const Y_OR_B = 5;

// Thumbstick axis indices
const THUMBSTICK_X = 2;
const THUMBSTICK_Y = 3;

// Dead zone threshold — Quest controllers have noticeable drift, 0.2 is safer
const DEAD_ZONE = 0.20;

// Play space bounds (meters) — keep image within a reasonable area
const BOUNDS = {
  minY: 0.0,   // Floor level — image can't go below the floor
  maxY: 4.0,   // Ceiling
  minXZ: -10,  // Horizontal range
  maxXZ: 10,
  minZ: -15,   // Depth range (negative = forward)
  maxZ: 2,     // Behind user limit
};

// Movement speeds (units per second)
const SPEED_NORMAL = 2.0;
const SPEED_FINE = 0.5;
const SPEED_ROTATION = Math.PI / 2; // 90 deg/s in radians
const SPEED_SCALE = 0.5;
const SPEED_DEPTH = 3.0;

// Opacity cycle values (0-100 integers mapped to 0.0-1.0 internal)
const OPACITY_STEPS = [25, 50, 75, 100];

// Max undo stack size
const MAX_UNDO = 10;

/**
 * Apply dead zone to a thumbstick axis value.
 * Returns 0 if within dead zone, otherwise scales proportionally
 * so the output range starts from 0 at the dead zone edge.
 * @param {number} value — raw axis value (-1 to 1)
 * @returns {number} — adjusted value
 */
function applyDeadZone(value) {
  const abs = Math.abs(value);
  if (abs <= DEAD_ZONE) return 0;
  // Scale from [DEAD_ZONE, 1] to [0, 1], preserving sign
  const sign = value > 0 ? 1 : -1;
  return sign * (abs - DEAD_ZONE) / (1 - DEAD_ZONE);
}

/**
 * Clamp a position to stay within the play space bounds.
 */
function clampPosition(x, y, z) {
  return {
    x: Math.max(BOUNDS.minXZ, Math.min(BOUNDS.maxXZ, x)),
    y: Math.max(BOUNDS.minY, Math.min(BOUNDS.maxY, y)),
    z: Math.max(BOUNDS.minZ, Math.min(BOUNDS.maxZ, z)),
  };
}

export class InputManager {
  /**
   * @param {ARRenderer} arRenderer — the AR renderer to apply transforms to
   */
  constructor(arRenderer) {
    this.ar = arRenderer;

    // Previous button states keyed by handedness then button index
    // e.g. { left: { 0: false, 1: false, ... }, right: { ... } }
    this._prevButtons = {
      left: {},
      right: {},
    };

    // Track fine mode state to fire onFineMode callbacks
    this._fineModeActive = false;

    // Undo stack: array of { position: {x,y,z}, rotation: number, scale: number }
    this._undoStack = [];

    // Track which continuous inputs are active so we only push undo once
    // at the start of a gesture, not every frame.
    this._activeInputs = {
      leftStick: false,   // left thumbstick translation
      rightStickX: false, // right thumbstick rotation
      rightStickY: false, // right thumbstick depth
      rightScale: false,  // right grip + thumbstick scale
    };

    // Opacity cycle index (tracks which step we're on)
    this._opacityIndex = 3; // Start at 100% (index 3 in OPACITY_STEPS)

    // Event callbacks — set by the consumer
    this.onPin = null;           // (isPinned: boolean) => void
    this.onOpacityChange = null; // (newOpacity: number) => void  (0-100 integer)
    this.onOutlineToggle = null; // () => void
    this.onUndo = null;          // () => void
    this.onSettingsToggle = null;// () => void
    this.onFineMode = null;      // (active: boolean) => void
  }

  /**
   * Capture the current transform state and push onto the undo stack.
   * Call this before any transform modification.
   */
  _pushUndo() {
    const pos = this.ar.getPosition();
    const rot = this.ar.getRotation();
    const scale = this.ar.getScale();
    this._undoStack.push({
      position: { x: pos.x, y: pos.y, z: pos.z },
      rotation: rot,
      scale: scale,
    });
    // Trim to max size
    if (this._undoStack.length > MAX_UNDO) {
      this._undoStack.shift();
    }
  }

  /**
   * Pop the last undo state and restore transforms.
   */
  _popUndo() {
    if (this._undoStack.length === 0) return;
    const state = this._undoStack.pop();
    this.ar.setPosition(state.position.x, state.position.y, state.position.z);
    this.ar.setRotation(state.rotation);
    this.ar.setScale(state.scale);
  }

  /**
   * Check if a button was just pressed (transition from released to pressed).
   * @param {string} hand — 'left' or 'right'
   * @param {number} index — button index
   * @param {boolean} currentPressed — current pressed state
   * @returns {boolean} — true if this is a new press
   */
  _justPressed(hand, index, currentPressed) {
    const prev = this._prevButtons[hand][index] || false;
    return currentPressed && !prev;
  }

  /**
   * Process input from all connected controllers for one frame.
   * @param {XRSession} session — the active XR session
   * @param {XRFrame} frame — the current frame
   * @param {XRReferenceSpace} refSpace — the reference space
   * @param {number} deltaTime — time since last frame in seconds
   */
  update(session, frame, refSpace, deltaTime) {
    if (!this.ar.mesh) return;

    // Clamp deltaTime to avoid huge jumps (e.g. after tab switch)
    const dt = Math.min(deltaTime, 0.1);

    const inputSources = session.inputSources;
    if (!inputSources) return;

    // Track whether fine mode is active this frame
    let fineModeThisFrame = false;

    for (const source of inputSources) {
      if (!source.gamepad || !source.handedness) continue;
      const hand = source.handedness;
      if (hand !== 'left' && hand !== 'right') continue;

      const gp = source.gamepad;
      const buttons = gp.buttons;
      const axes = gp.axes;

      // Read thumbstick with dead zone
      const stickX = applyDeadZone(axes[THUMBSTICK_X] || 0);
      const stickY = applyDeadZone(axes[THUMBSTICK_Y] || 0);

      // Read button pressed states
      const triggerPressed = buttons[TRIGGER] ? buttons[TRIGGER].pressed : false;
      const gripPressed = buttons[GRIP] ? buttons[GRIP].pressed : false;
      const xOrAPressed = buttons[X_OR_A] ? buttons[X_OR_A].pressed : false;
      const yOrBPressed = buttons[Y_OR_B] ? buttons[Y_OR_B].pressed : false;

      if (hand === 'left') {
        this._processLeft(stickX, stickY, triggerPressed, gripPressed, xOrAPressed, yOrBPressed, dt, frame, refSpace);
        // Track fine mode for callback
        if (triggerPressed) {
          fineModeThisFrame = true;
        }
      } else if (hand === 'right') {
        this._processRight(stickX, stickY, triggerPressed, gripPressed, xOrAPressed, yOrBPressed, dt);
      }

      // Update previous button states
      this._prevButtons[hand][TRIGGER] = triggerPressed;
      this._prevButtons[hand][GRIP] = gripPressed;
      this._prevButtons[hand][X_OR_A] = xOrAPressed;
      this._prevButtons[hand][Y_OR_B] = yOrBPressed;
    }

    // Fire fine mode callback on state change
    if (fineModeThisFrame !== this._fineModeActive) {
      this._fineModeActive = fineModeThisFrame;
      if (this.onFineMode) this.onFineMode(this._fineModeActive);
    }
  }

  /**
   * Process left controller inputs.
   */
  _processLeft(stickX, stickY, triggerPressed, gripPressed, xPressed, yPressed, dt, frame, refSpace) {
    const isPinned = this.ar.pinned;

    // --- X Button (press): Toggle outline mode ---
    if (this._justPressed('left', X_OR_A, xPressed)) {
      if (this.onOutlineToggle) this.onOutlineToggle();
    }

    // --- Y Button (press): Cycle opacity ---
    if (this._justPressed('left', Y_OR_B, yPressed)) {
      this._opacityIndex = (this._opacityIndex + 1) % OPACITY_STEPS.length;
      const newOpacity = OPACITY_STEPS[this._opacityIndex];
      this.ar.setOpacity(newOpacity / 100);
      if (this.onOpacityChange) this.onOpacityChange(newOpacity);
    }

    // --- Movement controls (locked when pinned) ---
    if (isPinned) return;

    // --- Grip (press): Reset position ---
    if (this._justPressed('left', GRIP, gripPressed)) {
      this._pushUndo();
      this.ar.resetPosition(this.ar.camera);
    }

    // --- Thumbstick X/Y: Move image (with fine mode when trigger held) ---
    const leftStickActive = stickX !== 0 || stickY !== 0;
    if (leftStickActive) {
      // Push undo only at the start of a new stick gesture
      if (!this._activeInputs.leftStick) {
        this._pushUndo();
        this._activeInputs.leftStick = true;
      }
      const speed = triggerPressed ? SPEED_FINE : SPEED_NORMAL;
      const pos = this.ar.getPosition();

      // X axis: left/right translation
      const dx = stickX * speed * dt;
      // Y axis: up/down translation (inverted: push forward = negative axes value = move up)
      const dy = -stickY * speed * dt;

      const clamped = clampPosition(pos.x + dx, pos.y + dy, pos.z);
      this.ar.setPosition(clamped.x, clamped.y, clamped.z);
    } else {
      this._activeInputs.leftStick = false;
    }
  }

  /**
   * Process right controller inputs.
   */
  _processRight(stickX, stickY, triggerPressed, gripPressed, aPressed, bPressed, dt) {
    const isPinned = this.ar.pinned;

    // --- Trigger (press): Pin/Unpin ---
    if (this._justPressed('right', TRIGGER, triggerPressed)) {
      const newPinned = !this.ar.pinned;
      this.ar.setPinned(newPinned);
      if (this.onPin) this.onPin(newPinned);
    }

    // --- A Button (press): Undo ---
    if (this._justPressed('right', X_OR_A, aPressed)) {
      this._popUndo();
      if (this.onUndo) this.onUndo();
    }

    // --- B Button (press): Toggle settings panel ---
    if (this._justPressed('right', Y_OR_B, bPressed)) {
      if (this.onSettingsToggle) this.onSettingsToggle();
    }

    // --- Movement controls (locked when pinned) ---
    if (isPinned) return;

    // --- Grip (hold) + thumbstick Y: Scale up/down ---
    const scaleActive = gripPressed && stickY !== 0;
    if (scaleActive) {
      if (!this._activeInputs.rightScale) {
        this._pushUndo();
        this._activeInputs.rightScale = true;
      }
      const currentScale = this.ar.getScale();
      // Push forward (negative stickY) = scale up, pull back = scale down
      const ds = -stickY * SPEED_SCALE * dt;
      const newScale = Math.max(0.05, currentScale + ds);
      this.ar.setScale(newScale);
      // Clear non-scale stick tracking since grip overrides
      this._activeInputs.rightStickX = false;
      this._activeInputs.rightStickY = false;
      return; // Grip+stick overrides normal stick behavior
    } else {
      this._activeInputs.rightScale = false;
    }

    // --- Thumbstick X: Rotate yaw ---
    if (stickX !== 0) {
      if (!this._activeInputs.rightStickX) {
        this._pushUndo();
        this._activeInputs.rightStickX = true;
      }
      const currentRotation = this.ar.getRotation();
      const dr = stickX * SPEED_ROTATION * dt;
      this.ar.setRotation(currentRotation + dr);
    } else {
      this._activeInputs.rightStickX = false;
    }

    // --- Thumbstick Y: Push/pull depth ---
    if (stickY !== 0) {
      if (!this._activeInputs.rightStickY) {
        this._pushUndo();
        this._activeInputs.rightStickY = true;
      }
      const pos = this.ar.getPosition();
      // Push forward (negative stickY) = further away (more negative Z)
      const dz = stickY * SPEED_DEPTH * dt;
      const clamped = clampPosition(pos.x, pos.y, pos.z + dz);
      this.ar.setPosition(clamped.x, clamped.y, clamped.z);
    } else {
      this._activeInputs.rightStickY = false;
    }
  }
}
