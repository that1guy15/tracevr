// ar-ui.js — HUD overlay module for WebXR AR mode

const AR_UI_STYLES = `
/* ---------- AR Reticle (crosshair) ---------- */

.ar-reticle {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 24px;
  height: 24px;
  pointer-events: none;
  z-index: 1010;
}

.ar-reticle::before,
.ar-reticle::after {
  content: '';
  position: absolute;
  background: rgba(255, 255, 255, 0.7);
}

/* Horizontal bar */
.ar-reticle::before {
  top: 50%;
  left: 0;
  width: 100%;
  height: 2px;
  transform: translateY(-50%);
}

/* Vertical bar */
.ar-reticle::after {
  left: 50%;
  top: 0;
  width: 2px;
  height: 100%;
  transform: translateX(-50%);
}

/* ---------- AR Border Indicator ---------- */

.ar-border-indicator {
  position: fixed;
  inset: 8px;
  pointer-events: none;
  z-index: 1005;
  border-radius: 4px;
  transition: border-color 200ms ease, border-style 200ms ease;
}

.ar-border-indicator--unpinned {
  border: 2px dashed var(--accent, #00E5A0);
}

.ar-border-indicator--pinned {
  border: 2px solid #00E5A0;
}

.ar-border-indicator--fine {
  border: 2px solid #FFD700;
}

/* ---------- AR Locked Text ---------- */

.ar-locked-text {
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  font-family: var(--font-mono, 'SF Mono', 'Fira Code', monospace);
  font-size: 2rem;
  font-weight: 700;
  color: #00E5A0;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  pointer-events: none;
  z-index: 1020;
  opacity: 0;
  animation: ar-locked-fade 1.5s ease forwards;
}

@keyframes ar-locked-fade {
  0%   { opacity: 0; transform: translate(-50%, -50%) scale(0.9); }
  15%  { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  70%  { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -50%) scale(1.05); }
}

/* ---------- AR Fine Mode Indicator ---------- */

.ar-fine-indicator {
  position: fixed;
  top: 50%;
  right: 20px;
  transform: translateY(-50%);
  font-family: var(--font-mono, 'SF Mono', 'Fira Code', monospace);
  font-size: 0.8rem;
  font-weight: 700;
  color: #FFD700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  pointer-events: none;
  z-index: 1015;
  background: rgba(10, 10, 15, 0.7);
  padding: 4px 10px;
  border-radius: 4px;
  border: 1px solid #FFD700;
}

/* ---------- AR Settings Panel ---------- */

.ar-settings-panel {
  position: fixed;
  bottom: 80px;
  left: 16px;
  min-width: 200px;
  max-width: 280px;
  background: rgba(10, 10, 15, 0.9);
  border: 1px solid var(--border, #2a2a3a);
  border-radius: 8px;
  padding: 14px 16px;
  pointer-events: auto;
  z-index: 1030;
  font-family: var(--font-mono, 'SF Mono', 'Fira Code', monospace);
  font-size: 0.82rem;
  color: var(--text-primary, #e0e0e0);
}

.ar-settings-panel__title {
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--accent, #00E5A0);
  margin-bottom: 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border, #2a2a3a);
}

.ar-settings-panel__row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 0;
  color: var(--text-secondary, #a0a0b0);
}

.ar-settings-panel__label {
  font-size: 0.78rem;
}

.ar-settings-panel__value {
  color: var(--text-primary, #e0e0e0);
  font-weight: 600;
}

.ar-settings-panel__exit {
  display: block;
  width: 100%;
  margin-top: 10px;
  min-height: 40px;
  padding: 6px 12px;
  font-size: 0.82rem;
  font-weight: 600;
  font-family: inherit;
  color: var(--danger, #ff4757);
  background: rgba(255, 71, 87, 0.1);
  border: 1px solid var(--danger, #ff4757);
  border-radius: 6px;
  cursor: pointer;
  pointer-events: auto;
}

.ar-settings-panel__exit:hover {
  background: rgba(255, 71, 87, 0.2);
}
`;

let stylesInjected = false;

function injectStyles() {
  if (stylesInjected) return;
  const style = document.createElement('style');
  style.setAttribute('data-ar-ui', '');
  style.textContent = AR_UI_STYLES;
  document.head.appendChild(style);
  stylesInjected = true;
}

export class ARUI {
  constructor() {
    // Static DOM references (exist in index.html)
    this.overlay = document.getElementById('ar-overlay');
    this.pinStateEl = document.getElementById('ar-pin-state');
    this.opacityDisplayEl = document.getElementById('ar-opacity-display');
    this.scaleDisplayEl = document.getElementById('ar-scale-display');
    this.pinBtn = document.getElementById('ar-pin-btn');

    // Dynamic elements (created/destroyed with show/hide)
    this.reticle = null;
    this.borderIndicator = null;
    this.lockedTextEl = null;
    this.fineIndicator = null;
    this.settingsPanel = null;

    // Timers
    this._lockedTimer = null;

    // State tracking
    this._isPinned = false;
    this._isFineMode = false;
    this._outlineEnabled = false;
  }

  /**
   * Show the AR overlay and create dynamic elements.
   */
  show() {
    injectStyles();

    if (this.overlay) {
      this.overlay.hidden = false;
    }

    // Create crosshair/reticle
    if (!this.reticle) {
      this.reticle = document.createElement('div');
      this.reticle.className = 'ar-reticle';
      document.body.appendChild(this.reticle);
    }

    // Create border indicator
    if (!this.borderIndicator) {
      this.borderIndicator = document.createElement('div');
      this.borderIndicator.className = 'ar-border-indicator ar-border-indicator--unpinned';
      document.body.appendChild(this.borderIndicator);
    }

    // Reset state displays
    this._isPinned = false;
    this._isFineMode = false;
    this.updatePinState(false);
  }

  /**
   * Hide the AR overlay and remove dynamic elements.
   */
  hide() {
    if (this.overlay) {
      this.overlay.hidden = true;
    }

    this._removeDynamic();
  }

  /**
   * Update pin state visuals.
   * @param {boolean} isPinned
   */
  updatePinState(isPinned) {
    this._isPinned = isPinned;

    // Update status text
    if (this.pinStateEl) {
      this.pinStateEl.textContent = isPinned ? 'Pinned' : 'Unpinned';
    }

    // Update button text
    if (this.pinBtn) {
      this.pinBtn.textContent = isPinned ? 'Unpin' : 'Pin';
    }

    // Toggle crosshair visibility (visible when unpinned)
    if (this.reticle) {
      this.reticle.style.display = isPinned ? 'none' : '';
    }

    // Update border indicator style
    this._updateBorderState();

    // Update settings panel if visible
    this._updateSettingsValues();
  }

  /**
   * Update the opacity display value.
   * @param {number} percent — integer 0-100
   */
  updateOpacity(percent) {
    if (this.opacityDisplayEl) {
      this.opacityDisplayEl.textContent = `${Math.round(percent)}%`;
    }
    this._updateSettingsValues();
  }

  /**
   * Update the scale display value.
   * @param {number} meters
   */
  updateScale(meters) {
    if (this.scaleDisplayEl) {
      this.scaleDisplayEl.textContent = `${meters.toFixed(1)}m`;
    }
    this._updateSettingsValues();
  }

  /**
   * Show a "LOCKED" text overlay that fades in and out over 1.5s.
   */
  showLocked() {
    // Remove any existing locked text and clear its timer
    this._removeLockedText();

    this.lockedTextEl = document.createElement('div');
    this.lockedTextEl.className = 'ar-locked-text';
    this.lockedTextEl.textContent = 'LOCKED';
    document.body.appendChild(this.lockedTextEl);

    // Remove after animation completes (1.5s)
    this._lockedTimer = setTimeout(() => {
      this._removeLockedText();
    }, 1500);
  }

  /**
   * Toggle fine-adjustment mode visual feedback.
   * @param {boolean} active
   */
  setFineMode(active) {
    this._isFineMode = active;

    if (active) {
      // Show fine indicator
      if (!this.fineIndicator) {
        this.fineIndicator = document.createElement('div');
        this.fineIndicator.className = 'ar-fine-indicator';
        this.fineIndicator.textContent = 'FINE';
        document.body.appendChild(this.fineIndicator);
      }
    } else {
      // Remove fine indicator
      if (this.fineIndicator) {
        this.fineIndicator.remove();
        this.fineIndicator = null;
      }
    }

    // Update border color
    this._updateBorderState();
  }

  /**
   * Show or hide the floating settings panel.
   * @param {boolean} show
   */
  showSettingsPanel(show) {
    if (show) {
      if (!this.settingsPanel) {
        this.settingsPanel = this._createSettingsPanel();
        document.body.appendChild(this.settingsPanel);
      }
      this.settingsPanel.style.display = '';
      this._updateSettingsValues();
    } else {
      if (this.settingsPanel) {
        this.settingsPanel.remove();
        this.settingsPanel = null;
      }
    }
  }

  /**
   * Update outline status indicator in the settings panel.
   * @param {boolean} enabled
   */
  setOutline(enabled) {
    this._outlineEnabled = enabled;
    this._updateSettingsValues();
  }

  /**
   * Remove all dynamic elements and reset state.
   */
  dispose() {
    this.hide();

    // Reset static element text to defaults
    if (this.pinStateEl) this.pinStateEl.textContent = 'Unpinned';
    if (this.opacityDisplayEl) this.opacityDisplayEl.textContent = '60%';
    if (this.scaleDisplayEl) this.scaleDisplayEl.textContent = '1.0m';
    if (this.pinBtn) this.pinBtn.textContent = 'Pin';

    this._isPinned = false;
    this._isFineMode = false;
    this._outlineEnabled = false;
  }

  // ---- Private helpers ----

  /**
   * Remove all dynamically created elements.
   */
  _removeDynamic() {
    if (this.reticle) {
      this.reticle.remove();
      this.reticle = null;
    }

    if (this.borderIndicator) {
      this.borderIndicator.remove();
      this.borderIndicator = null;
    }

    this._removeLockedText();

    if (this.fineIndicator) {
      this.fineIndicator.remove();
      this.fineIndicator = null;
    }

    if (this.settingsPanel) {
      this.settingsPanel.remove();
      this.settingsPanel = null;
    }
  }

  /**
   * Remove the locked text element and clear its timer.
   */
  _removeLockedText() {
    if (this._lockedTimer) {
      clearTimeout(this._lockedTimer);
      this._lockedTimer = null;
    }
    if (this.lockedTextEl) {
      this.lockedTextEl.remove();
      this.lockedTextEl = null;
    }
  }

  /**
   * Update the border indicator class based on current state.
   * Priority: fine mode > pinned > unpinned
   */
  _updateBorderState() {
    if (!this.borderIndicator) return;

    this.borderIndicator.className = 'ar-border-indicator';

    if (this._isFineMode) {
      this.borderIndicator.classList.add('ar-border-indicator--fine');
    } else if (this._isPinned) {
      this.borderIndicator.classList.add('ar-border-indicator--pinned');
    } else {
      this.borderIndicator.classList.add('ar-border-indicator--unpinned');
    }
  }

  /**
   * Create the settings panel DOM structure.
   * @returns {HTMLElement}
   */
  _createSettingsPanel() {
    const panel = document.createElement('div');
    panel.className = 'ar-settings-panel';

    panel.innerHTML = `
      <div class="ar-settings-panel__title">Settings</div>
      <div class="ar-settings-panel__row">
        <span class="ar-settings-panel__label">Opacity</span>
        <span class="ar-settings-panel__value" data-settings="opacity">${this.opacityDisplayEl?.textContent || '60%'}</span>
      </div>
      <div class="ar-settings-panel__row">
        <span class="ar-settings-panel__label">Scale</span>
        <span class="ar-settings-panel__value" data-settings="scale">${this.scaleDisplayEl?.textContent || '1.0m'}</span>
      </div>
      <div class="ar-settings-panel__row">
        <span class="ar-settings-panel__label">Pin</span>
        <span class="ar-settings-panel__value" data-settings="pin">${this._isPinned ? 'Pinned' : 'Unpinned'}</span>
      </div>
      <div class="ar-settings-panel__row">
        <span class="ar-settings-panel__label">Outline</span>
        <span class="ar-settings-panel__value" data-settings="outline">${this._outlineEnabled ? 'On' : 'Off'}</span>
      </div>
      <button class="ar-settings-panel__exit" type="button">Exit AR</button>
    `;

    // Wire up the exit button to trigger the same action as the main exit button
    const exitBtn = panel.querySelector('.ar-settings-panel__exit');
    exitBtn.addEventListener('click', () => {
      const mainExitBtn = document.getElementById('ar-exit-btn');
      if (mainExitBtn) mainExitBtn.click();
    });

    return panel;
  }

  /**
   * Sync settings panel values with current state.
   */
  _updateSettingsValues() {
    if (!this.settingsPanel) return;

    const opacityVal = this.settingsPanel.querySelector('[data-settings="opacity"]');
    if (opacityVal) opacityVal.textContent = this.opacityDisplayEl?.textContent || '';

    const scaleVal = this.settingsPanel.querySelector('[data-settings="scale"]');
    if (scaleVal) scaleVal.textContent = this.scaleDisplayEl?.textContent || '';

    const pinVal = this.settingsPanel.querySelector('[data-settings="pin"]');
    if (pinVal) pinVal.textContent = this._isPinned ? 'Pinned' : 'Unpinned';

    const outlineVal = this.settingsPanel.querySelector('[data-settings="outline"]');
    if (outlineVal) outlineVal.textContent = this._outlineEnabled ? 'On' : 'Off';
  }
}
