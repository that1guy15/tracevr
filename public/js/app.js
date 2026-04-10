// TraceVR — Main App Controller
import { ImageLibrary, showToast } from './library.js';
import { ImageProcessor } from './image-tools.js';
import { ARSession } from './ar-session.js';
import { InputManager } from './ar-input.js';
import { ARUI } from './ar-ui.js';
import { VRPanels } from './ar-panels.js';

const imageProcessor = new ImageProcessor();
let arSession = null;
let inputManager = null;
let vrPanels = null;
const arUI = new ARUI();

// ─── App State ─────────────────────────────────────────────
const state = {
  selectedImage: null,   // { id, originalName, width, height, fullUrl, ... }
  sourceImage: null,     // HTMLImageElement of the loaded full-size image
  settings: {
    cropPreset: 'free',
    cropX: 0,
    cropY: 0,
    cropW: 100,
    cropH: 100,
    opacity: 60,
    scale: 1.0,
    brightness: 0,
    contrast: 0,
    invert: false,
    outline: false,
    edgeSensitivity: 30
  }
};

export { state };

// ─── Default settings snapshot for reset ───────────────────
const DEFAULT_SETTINGS = { ...state.settings };

// ─── Crop preset ratios ────────────────────────────────────
const CROP_PRESETS = {
  free:   null,
  '1:1':  1 / 1,
  '4:3':  4 / 3,
  '3:4':  3 / 4,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '2:3':  2 / 3,
  '3:2':  3 / 2
};

// Map crop button IDs to preset keys
const CROP_BTN_MAP = {
  'crop-free':  'free',
  'crop-1-1':   '1:1',
  'crop-4-3':   '4:3',
  'crop-3-4':   '3:4',
  'crop-16-9':  '16:9',
  'crop-9-16':  '9:16',
  'crop-2-3':   '2:3',
  'crop-3-2':   '3:2'
};

// ─── Slider config ─────────────────────────────────────────
// Maps DOM slider id → state key, display suffix, and parser
const SLIDER_CONFIG = {
  'crop-x':                  { key: 'cropX',           suffix: '%' },
  'crop-y':                  { key: 'cropY',           suffix: '%' },
  'crop-w':                  { key: 'cropW',           suffix: '%' },
  'crop-h':                  { key: 'cropH',           suffix: '%' },
  'opacity-slider':          { key: 'opacity',         suffix: '%' },
  'scale-slider':            { key: 'scale',           suffix: 'm',  parse: parseFloat },
  'brightness-slider':       { key: 'brightness',      suffix: '' },
  'contrast-slider':         { key: 'contrast',        suffix: '' },
  'edge-sensitivity-slider': { key: 'edgeSensitivity', suffix: '' }
};

// ─── Module-level references ───────────────────────────────
let library = null;

// ─── DOM Ready ─────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  console.log('TraceVR v1.0.0 loaded');
  initLibrary();
  checkWebXRSupport();
  wireUploadZone();
  wireUrlLoad();
  wireCropPresets();
  wireSliders();
  wireToggles();
  wireActionButtons();
});

// ─── 1. Image Library ──────────────────────────────────────
function initLibrary() {
  const gridEl = document.getElementById('library-grid');
  if (!gridEl) {
    console.error('Missing #library-grid element');
    return;
  }

  library = new ImageLibrary(gridEl, onImageSelected);
  library.loadImages();
}

/**
 * Called when user clicks a library card.
 */
async function onImageSelected(imageData) {
  state.selectedImage = imageData;

  try {
    const img = await loadImage(imageData.fullUrl);
    state.sourceImage = img;
    updatePreview();

    // Scroll to adjust section
    const adjustSection = document.getElementById('section-adjust');
    if (adjustSection) {
      adjustSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  } catch (err) {
    showToast('Failed to load full-size image', 'error');
    console.error('onImageSelected:', err);
  }
}

/**
 * Load an image by URL, returning a promise that resolves to an HTMLImageElement.
 */
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

// ─── 2. WebXR Support Check ────────────────────────────────
async function checkWebXRSupport() {
  const statusBar = document.getElementById('xr-status-bar');
  const statusIndicator = statusBar?.querySelector('.xr-status-indicator');
  const statusText = statusBar?.querySelector('.xr-status-text');
  const arBtn = document.getElementById('enter-ar-btn');
  const notSupportedEl = document.getElementById('ar-not-supported');

  let supported = false;
  try {
    supported = await navigator.xr?.isSessionSupported('immersive-ar');
  } catch {
    supported = false;
  }

  if (supported) {
    if (statusText) statusText.textContent = 'WebXR AR: Supported';
    if (statusBar) statusBar.classList.add('ready');
  } else {
    if (statusText) statusText.textContent = 'WebXR AR: Not available';
    if (statusBar) statusBar.classList.add('not-supported');
    if (arBtn) arBtn.disabled = true;
    if (notSupportedEl) notSupportedEl.hidden = false;
  }

  // Quest model detection
  const ua = navigator.userAgent || '';
  if (ua.includes('Quest 2')) {
    // Show Quest 2 reminder
    const notice = document.querySelector('.quest-notice');
    if (notice) notice.style.display = 'block';
  } else if (ua.includes('Quest 3') || ua.includes('Quest Pro')) {
    const notice = document.querySelector('.quest-notice');
    if (notice) notice.style.display = 'none';
  }
}

// ─── 3. Upload Zone ────────────────────────────────────────
function wireUploadZone() {
  const uploadZone = document.getElementById('upload-zone');
  const fileInput = document.getElementById('file-input');

  if (!uploadZone || !fileInput) return;

  // Click zone to trigger file picker
  uploadZone.addEventListener('click', () => fileInput.click());

  // File input change
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (file && library) {
      await library.uploadFile(file);
    }
    fileInput.value = ''; // reset so same file can be re-uploaded
  });

  // Drag-and-drop
  uploadZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadZone.classList.add('drag-over');
  });

  uploadZone.addEventListener('dragleave', (e) => {
    e.preventDefault();
    uploadZone.classList.remove('drag-over');
  });

  uploadZone.addEventListener('drop', async (e) => {
    e.preventDefault();
    uploadZone.classList.remove('drag-over');

    const file = e.dataTransfer.files[0];
    if (file && library) {
      await library.uploadFile(file);
    }
  });
}

// ─── 4. URL Load ───────────────────────────────────────────
function wireUrlLoad() {
  const urlInput = document.getElementById('url-input');
  const urlBtn = document.getElementById('url-load-btn');

  if (!urlInput || !urlBtn) return;

  urlBtn.addEventListener('click', async () => {
    const url = urlInput.value.trim();
    if (!url) {
      showToast('Enter an image URL', 'error');
      return;
    }

    try {
      const img = await loadImage(url);
      state.selectedImage = {
        id: null,
        originalName: url.split('/').pop() || 'url-image',
        width: img.naturalWidth,
        height: img.naturalHeight,
        fullUrl: url
      };
      state.sourceImage = img;
      updatePreview();

      if (library) library.clearSelection();

      const adjustSection = document.getElementById('section-adjust');
      if (adjustSection) {
        adjustSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }

      showToast('Image loaded from URL', 'success');
    } catch {
      showToast('Failed to load image from URL', 'error');
    }
  });
}

// ─── 5. Crop Presets ───────────────────────────────────────
function wireCropPresets() {
  const buttons = document.querySelectorAll('.crop-presets .btn-preset');

  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      const preset = CROP_BTN_MAP[btn.id];
      if (!preset) return;

      state.settings.cropPreset = preset;

      // Update active button
      buttons.forEach(b => {
        b.classList.remove('btn-preset-active');
      });
      btn.classList.add('btn-preset-active');

      // Auto-calculate crop dimensions for ratio presets
      applyCropPreset(preset);
      syncSlidersToState();
      updatePreview();
    });
  });
}

/**
 * Apply crop preset ratio: adjust cropW/cropH and center the crop area.
 */
function applyCropPreset(preset) {
  const ratio = CROP_PRESETS[preset];
  if (!ratio) {
    // Free mode: reset to full image
    state.settings.cropX = 0;
    state.settings.cropY = 0;
    state.settings.cropW = 100;
    state.settings.cropH = 100;
    return;
  }

  // Fit the largest rectangle of the given ratio inside 100x100
  let w, h;
  if (ratio >= 1) {
    w = 100;
    h = 100 / ratio;
  } else {
    h = 100;
    w = 100 * ratio;
  }

  // Center it
  state.settings.cropW = Math.round(w);
  state.settings.cropH = Math.round(h);
  state.settings.cropX = Math.round((100 - w) / 2);
  state.settings.cropY = Math.round((100 - h) / 2);
}

// ─── 6. Sliders ────────────────────────────────────────────
function wireSliders() {
  for (const [sliderId, config] of Object.entries(SLIDER_CONFIG)) {
    const slider = document.getElementById(sliderId);
    if (!slider) continue;

    // Set initial value from state
    slider.value = state.settings[config.key];
    updateSliderDisplay(sliderId, config);

    slider.addEventListener('input', () => {
      const parse = config.parse || parseInt;
      state.settings[config.key] = parse(slider.value);
      updateSliderDisplay(sliderId, config);
      updatePreview();
    });
  }
}

/**
 * Update the value display span next to a slider.
 * Finds the span with data-for matching the slider id.
 */
function updateSliderDisplay(sliderId, config) {
  const displayEl = document.querySelector(`.slider-value[data-for="${sliderId}"]`);
  if (!displayEl) return;

  const val = state.settings[config.key];
  displayEl.textContent = `${val}${config.suffix}`;
}

/**
 * Sync all slider DOM elements to the current state values.
 */
function syncSlidersToState() {
  for (const [sliderId, config] of Object.entries(SLIDER_CONFIG)) {
    const slider = document.getElementById(sliderId);
    if (!slider) continue;
    slider.value = state.settings[config.key];
    updateSliderDisplay(sliderId, config);
  }
}

// ─── 7. Toggles ────────────────────────────────────────────
function wireToggles() {
  const invertToggle = document.getElementById('invert-toggle');
  const outlineToggle = document.getElementById('outline-toggle');
  const edgeGroup = document.getElementById('edge-sensitivity-group');

  if (invertToggle) {
    invertToggle.checked = state.settings.invert;
    invertToggle.addEventListener('change', () => {
      state.settings.invert = invertToggle.checked;
      updatePreview();
    });
  }

  if (outlineToggle) {
    outlineToggle.checked = state.settings.outline;
    outlineToggle.addEventListener('change', () => {
      state.settings.outline = outlineToggle.checked;
      // Show/hide edge sensitivity controls
      if (edgeGroup) {
        edgeGroup.hidden = !outlineToggle.checked;
      }
      updatePreview();
    });

    // Initial visibility
    if (edgeGroup) {
      edgeGroup.hidden = !state.settings.outline;
    }
  }
}

// ─── 8. Action Buttons ─────────────────────────────────────
function wireActionButtons() {
  // Reset All
  const resetBtn = document.getElementById('reset-all-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      Object.assign(state.settings, { ...DEFAULT_SETTINGS });
      syncSlidersToState();

      // Reset toggles
      const invertToggle = document.getElementById('invert-toggle');
      const outlineToggle = document.getElementById('outline-toggle');
      const edgeGroup = document.getElementById('edge-sensitivity-group');
      if (invertToggle) invertToggle.checked = false;
      if (outlineToggle) outlineToggle.checked = false;
      if (edgeGroup) edgeGroup.hidden = true;

      // Reset crop preset buttons
      const cropBtns = document.querySelectorAll('.crop-presets .btn-preset');
      cropBtns.forEach(b => {
        b.classList.toggle('btn-preset-active', b.id === 'crop-free');
      });

      updatePreview();
      showToast('Settings reset', 'info');
    });
  }

  // Clear (deselect image)
  const clearBtn = document.getElementById('clear-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      state.selectedImage = null;
      state.sourceImage = null;
      if (library) library.clearSelection();
      clearPreview();
    });
  }

  // Enter AR
  const arBtn = document.getElementById('enter-ar-btn');
  if (arBtn) {
    arBtn.addEventListener('click', async () => {
      if (!state.sourceImage) {
        showToast('Select an image first', 'error');
        return;
      }

      // Pre-process image BEFORE requesting session (user gesture requirement)
      const dataURL = imageProcessor.getProcessedDataURL(state.sourceImage, state.settings);

      try {
        arSession = new ARSession();

        arSession.onSessionEnd = () => {
          // Return to setup UI, preserve settings
          arUI.hide();
          const ov = document.getElementById('ar-overlay');
          if (ov) ov.hidden = true;
          inputManager = null;
          if (vrPanels) { vrPanels.dispose(); vrPanels = null; }
          showToast('AR session ended', 'info');
        };

        // CRITICAL: Unhide and force render the overlay BEFORE requestSession.
        // The browser ignores hidden/unrendered elements as DOM overlay roots.
        const overlayEl = document.getElementById('ar-overlay');
        if (overlayEl) {
          overlayEl.hidden = false;
          overlayEl.style.display = 'flex';
          overlayEl.offsetHeight; // Force synchronous reflow
        }

        // Start the AR session with DOM overlay for in-VR HTML controls
        await arSession.start(dataURL, state.settings, overlayEl);

        // Check DOM overlay status and log for debugging
        if (!arSession.domOverlayActive) {
          console.warn('[TraceVR] DOM overlay not active — HTML controls will not be visible in VR');
        }

        // Set up InputManager and 3D VR panels
        const renderer = arSession.getRenderer();
        inputManager = new InputManager(renderer);

        // Create 3D WebGL panels (visible in VR, unlike HTML DOM overlay)
        vrPanels = new VRPanels(renderer.scene);
        vrPanels.updateSettings(state.settings);

        inputManager.onPin = (isPinned) => {
          arUI.updatePinState(isPinned);
          if (isPinned) arUI.showLocked();
        };
        inputManager.onOpacityChange = (newOpacity) => {
          state.settings.opacity = newOpacity;
          arUI.updateOpacity(newOpacity);
        };
        inputManager.onOutlineToggle = () => {
          state.settings.outline = !state.settings.outline;
          arUI.setOutline(state.settings.outline);
        };
        inputManager.onSettingsToggle = () => {
          // Toggle 3D WebGL settings panel (visible in VR)
          if (vrPanels) {
            vrPanels._settingsVisible = !vrPanels._settingsVisible;
            vrPanels.showSettings(vrPanels._settingsVisible);
            if (vrPanels._settingsVisible) {
              vrPanels.updateSettings(state.settings);
              // Position relative to XR camera
              const xrCamera = renderer.renderer?.xr?.getCamera?.();
              if (xrCamera) vrPanels.updatePosition(xrCamera);
            }
          }
          // Also toggle HTML toolbar as fallback
          const toolbarBody = document.getElementById('ar-toolbar-body');
          if (toolbarBody) toolbarBody.hidden = !toolbarBody.hidden;
        };
        inputManager.onFineMode = (active) => {
          arUI.setFineMode(active);
        };
        inputManager.onUndo = () => {
          showToast('Undo', 'info');
        };
        inputManager.onPlacementStep = (step) => {
          const statusEl = document.getElementById('ar-placement-text');
          if (statusEl) statusEl.textContent = 'Now point at opposite corner, pull trigger';
        };
        inputManager.onPlacementComplete = () => {
          const statusEl = document.getElementById('ar-placement-status');
          if (statusEl) statusEl.hidden = true;
          showToast('Image placed', 'success');
        };
        inputManager.onCornerSelected = (cornerName) => {
          if (cornerName) {
            showToast(`Corner selected — now click where to place it`, 'info');
          }
        };
        inputManager.onCornerPlaced = () => {
          showToast('Corner placed', 'success');
        };

        // Wire frame callback for controller input
        let lastTimestamp = 0;
        arSession.onFrameCallback = (session, frame, refSpace) => {
          const now = frame.predictedDisplayTime || performance.now();
          const dt = lastTimestamp ? (now - lastTimestamp) / 1000 : 0.016;
          lastTimestamp = now;
          inputManager.update(session, frame, refSpace, Math.min(dt, 0.1));

          // Sync scale display
          const currentScale = renderer.getScale();
          state.settings.scale = parseFloat(currentScale.toFixed(1));
          arUI.updateScale(currentScale);

          // Update 3D VR panels
          if (vrPanels) {
            const xrCam = renderer.renderer?.xr?.getCamera?.();
            if (xrCam) vrPanels.updatePosition(xrCam);
            if (vrPanels._settingsVisible) {
              vrPanels.updateSettings(state.settings);
            }
          }
        };

        // Show AR UI overlay and sync toolbar
        arUI.show();
        arUI.updateOpacity(state.settings.opacity);
        arUI.updateScale(state.settings.scale);
        arUI.updatePinState(false);
        syncARToolbar();
        loadVRLibrary();

        // Show 3D controls reference briefly on first entry
        if (vrPanels) {
          const xrCamera = renderer.renderer?.xr?.getCamera?.();
          vrPanels.showSettings(true);
          vrPanels.showControls(true);
          vrPanels._settingsVisible = true;
          vrPanels.updateSettings(state.settings);
          // Position will happen on first frame when camera is available
          vrPanels._needsRepositionSettings = true;
          vrPanels._needsRepositionControls = true;
        }
      } catch (err) {
        console.error('AR session error:', err);
        showToast('Failed to start AR session: ' + err.message, 'error');
        // Re-hide overlay on failure
        const ov = document.getElementById('ar-overlay');
        if (ov) ov.hidden = true;
      }
    });
  }

  // AR overlay buttons
  wireAROverlayButtons();
}

// ─── 9. Preview ────────────────────────────────────────────
function updatePreview() {
  if (!state.sourceImage) return;

  const canvas = document.getElementById('preview-canvas');
  if (!canvas) return;

  const previewContainer = document.getElementById('preview-container');
  const ctx = canvas.getContext('2d');
  const s = state.settings;

  // Add loading state
  if (previewContainer) previewContainer.classList.add('loading');

  // Use ImageProcessor for the full pipeline
  const dataURL = imageProcessor.getProcessedDataURL(state.sourceImage, s);

  // Draw the processed result onto the preview canvas
  const previewImg = new Image();
  previewImg.onload = () => {
    canvas.width = previewImg.naturalWidth;
    canvas.height = previewImg.naturalHeight;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = s.opacity / 100;
    ctx.drawImage(previewImg, 0, 0);
    ctx.globalAlpha = 1.0;

    // Remove loading state
    if (previewContainer) previewContainer.classList.remove('loading');
  };
  previewImg.src = dataURL;

  // Update all slider value displays
  syncSliderDisplays();
}

/**
 * Clear the preview canvas.
 */
function clearPreview() {
  const canvas = document.getElementById('preview-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Refresh all slider value displays from current state.
 */
function syncSliderDisplays() {
  for (const [sliderId, config] of Object.entries(SLIDER_CONFIG)) {
    updateSliderDisplay(sliderId, config);
  }
}

// ─── 10. AR Overlay Controls ──────────────────────────────
const OPACITY_CYCLE = [25, 50, 75, 100];

function wireAROverlayButtons() {
  const opacityBtn = document.getElementById('ar-opacity-btn');
  const scaleDownBtn = document.getElementById('ar-scale-down-btn');
  const scaleUpBtn = document.getElementById('ar-scale-up-btn');
  const pinBtn = document.getElementById('ar-pin-btn');
  const exitBtn = document.getElementById('ar-exit-btn');
  const placeBtn = document.getElementById('ar-place-btn');

  // Place button — enters two-point placement mode
  if (placeBtn) {
    placeBtn.addEventListener('click', () => {
      if (!arSession?.isActive() || !inputManager) return;
      inputManager.startPlacementMode();
      const statusEl = document.getElementById('ar-placement-status');
      const textEl = document.getElementById('ar-placement-text');
      if (textEl) textEl.textContent = 'Point at wall corner 1, pull trigger';
      if (statusEl) statusEl.hidden = false;
      showToast('Placement mode: point and pull trigger for 2 corners', 'info');
    });
  }

  if (opacityBtn) {
    opacityBtn.addEventListener('click', () => {
      if (!arSession?.isActive()) return;
      const renderer = arSession.getRenderer();
      const current = Math.round((renderer.mesh?.material.opacity || 0.6) * 100);
      const idx = OPACITY_CYCLE.indexOf(current);
      const next = OPACITY_CYCLE[(idx + 1) % OPACITY_CYCLE.length];
      renderer.setOpacity(next / 100);
      state.settings.opacity = next;
      syncARToolbar();
      updateARStatus();
    });
  }

  if (scaleDownBtn) {
    scaleDownBtn.addEventListener('click', () => {
      if (!arSession?.isActive()) return;
      const renderer = arSession.getRenderer();
      const current = renderer.getScale();
      const next = Math.max(0.1, current - 0.1);
      renderer.setScale(next);
      state.settings.scale = parseFloat(next.toFixed(1));
      syncARToolbar();
      updateARStatus();
    });
  }

  if (scaleUpBtn) {
    scaleUpBtn.addEventListener('click', () => {
      if (!arSession?.isActive()) return;
      const renderer = arSession.getRenderer();
      const current = renderer.getScale();
      const next = Math.min(5.0, current + 0.1);
      renderer.setScale(next);
      state.settings.scale = parseFloat(next.toFixed(1));
      syncARToolbar();
      updateARStatus();
    });
  }

  if (pinBtn) {
    pinBtn.addEventListener('click', () => {
      if (!arSession?.isActive()) return;
      const renderer = arSession.getRenderer();
      renderer.setPinned(!renderer.pinned);
      arUI.updatePinState(renderer.pinned);
      if (renderer.pinned) arUI.showLocked();
      updateARStatus();
    });
  }

  if (exitBtn) {
    exitBtn.addEventListener('click', () => {
      if (arSession?.isActive()) {
        arSession.stop();
      }
    });
  }

  // Toolbar toggle
  const toolbarToggle = document.getElementById('ar-toolbar-toggle');
  const toolbarBody = document.getElementById('ar-toolbar-body');
  if (toolbarToggle && toolbarBody) {
    toolbarToggle.addEventListener('click', () => {
      toolbarBody.hidden = !toolbarBody.hidden;
    });
  }

  // Controller reference toggle
  const refToggle = document.getElementById('ar-controls-ref-toggle');
  const refBody = document.getElementById('ar-controls-ref-body');
  if (refToggle && refBody) {
    refToggle.addEventListener('click', () => {
      refBody.hidden = !refBody.hidden;
    });
  }

  // In-VR toolbar sliders
  wireARToolbarSliders();
}

// ─── 11. In-VR Toolbar Sliders ────────────────────────────

function wireARToolbarSliders() {
  const opSlider = document.getElementById('ar-opacity-slider');
  const scSlider = document.getElementById('ar-scale-slider');
  const brSlider = document.getElementById('ar-brightness-slider');
  const ctSlider = document.getElementById('ar-contrast-slider');
  const edSlider = document.getElementById('ar-edge-slider');
  const invToggle = document.getElementById('ar-invert-toggle');
  const outToggle = document.getElementById('ar-outline-toggle');
  const edgeRow = document.getElementById('ar-edge-row');

  // Opacity slider
  if (opSlider) {
    opSlider.addEventListener('input', () => {
      if (!arSession?.isActive()) return;
      const val = parseInt(opSlider.value);
      state.settings.opacity = val;
      arSession.getRenderer().setOpacity(val / 100);
      document.getElementById('ar-opacity-val').textContent = `${val}%`;
      arUI.updateOpacity(val);
    });
  }

  // Scale slider (value is 1-50, map to 0.1-5.0)
  if (scSlider) {
    scSlider.addEventListener('input', () => {
      if (!arSession?.isActive()) return;
      const val = parseInt(scSlider.value) / 10;
      state.settings.scale = val;
      arSession.getRenderer().setScale(val);
      document.getElementById('ar-scale-val').textContent = `${val.toFixed(1)}m`;
      arUI.updateScale(val);
    });
  }

  // Brightness — requires re-processing the image
  if (brSlider) {
    brSlider.addEventListener('input', () => {
      if (!arSession?.isActive() || !state.sourceImage) return;
      state.settings.brightness = parseInt(brSlider.value);
      document.getElementById('ar-brightness-val').textContent = `${state.settings.brightness}`;
      reprocessARImage();
    });
  }

  // Contrast
  if (ctSlider) {
    ctSlider.addEventListener('input', () => {
      if (!arSession?.isActive() || !state.sourceImage) return;
      state.settings.contrast = parseInt(ctSlider.value);
      document.getElementById('ar-contrast-val').textContent = `${state.settings.contrast}`;
      reprocessARImage();
    });
  }

  // Edge sensitivity
  if (edSlider) {
    edSlider.addEventListener('input', () => {
      if (!arSession?.isActive() || !state.sourceImage) return;
      state.settings.edgeSensitivity = parseInt(edSlider.value);
      document.getElementById('ar-edge-val').textContent = `${state.settings.edgeSensitivity}`;
      reprocessARImage();
    });
  }

  // Invert toggle
  if (invToggle) {
    invToggle.addEventListener('change', () => {
      if (!arSession?.isActive() || !state.sourceImage) return;
      state.settings.invert = invToggle.checked;
      reprocessARImage();
    });
  }

  // Outline toggle
  if (outToggle) {
    outToggle.addEventListener('change', () => {
      if (!arSession?.isActive() || !state.sourceImage) return;
      state.settings.outline = outToggle.checked;
      if (edgeRow) edgeRow.hidden = !outToggle.checked;
      arUI.setOutline(outToggle.checked);
      reprocessARImage();
    });
  }
}

/**
 * Re-process the source image with current settings and reload the AR texture.
 * Debounced to avoid processing on every slider tick.
 */
let _reprocessTimer = null;
function reprocessARImage() {
  if (_reprocessTimer) clearTimeout(_reprocessTimer);
  _reprocessTimer = setTimeout(() => {
    if (!arSession?.isActive() || !state.sourceImage) return;
    const dataURL = imageProcessor.getProcessedDataURL(state.sourceImage, state.settings);
    arSession.getRenderer().loadImage(dataURL, state.settings.scale);
    arSession.getRenderer().setOpacity(state.settings.opacity / 100);
  }, 150);
}

/**
 * Sync the AR toolbar slider values to match current state.
 */
function syncARToolbar() {
  const opSlider = document.getElementById('ar-opacity-slider');
  const scSlider = document.getElementById('ar-scale-slider');
  const brSlider = document.getElementById('ar-brightness-slider');
  const ctSlider = document.getElementById('ar-contrast-slider');
  const edSlider = document.getElementById('ar-edge-slider');
  const invToggle = document.getElementById('ar-invert-toggle');
  const outToggle = document.getElementById('ar-outline-toggle');
  const edgeRow = document.getElementById('ar-edge-row');

  if (opSlider) { opSlider.value = state.settings.opacity; document.getElementById('ar-opacity-val').textContent = `${state.settings.opacity}%`; }
  if (scSlider) { scSlider.value = Math.round(state.settings.scale * 10); document.getElementById('ar-scale-val').textContent = `${state.settings.scale.toFixed(1)}m`; }
  if (brSlider) { brSlider.value = state.settings.brightness; document.getElementById('ar-brightness-val').textContent = `${state.settings.brightness}`; }
  if (ctSlider) { ctSlider.value = state.settings.contrast; document.getElementById('ar-contrast-val').textContent = `${state.settings.contrast}`; }
  if (edSlider) { edSlider.value = state.settings.edgeSensitivity; document.getElementById('ar-edge-val').textContent = `${state.settings.edgeSensitivity}`; }
  if (invToggle) invToggle.checked = state.settings.invert;
  if (outToggle) outToggle.checked = state.settings.outline;
  if (edgeRow) edgeRow.hidden = !state.settings.outline;
}

function updateARStatus() {
  if (!arSession) return;
  const renderer = arSession.getRenderer();
  const pinEl = document.getElementById('ar-pin-state');
  const opacityEl = document.getElementById('ar-opacity-display');
  const scaleEl = document.getElementById('ar-scale-display');

  if (pinEl) pinEl.textContent = renderer.pinned ? 'Pinned' : 'Unpinned';
  if (opacityEl) opacityEl.textContent = `${state.settings.opacity}%`;
  if (scaleEl) scaleEl.textContent = `${state.settings.scale.toFixed(1)}m`;
}

// ─── 12. In-VR File Management ────────────────────────────

/**
 * Load the image library thumbnails into the VR overlay panel.
 */
async function loadVRLibrary() {
  const container = document.getElementById('ar-vr-library');
  if (!container) return;

  try {
    const res = await fetch('/api/images');
    if (!res.ok) return;
    const images = await res.json();

    container.innerHTML = '';
    if (images.length === 0) {
      container.innerHTML = '<span class="ar-vr-library__empty">No images</span>';
      return;
    }

    for (const img of images) {
      const thumb = document.createElement('img');
      thumb.className = 'ar-vr-library__thumb';
      thumb.src = img.thumbnailUrl;
      thumb.alt = img.originalName;
      thumb.title = img.originalName;
      if (state.selectedImage?.id === img.id) {
        thumb.classList.add('selected');
      }
      thumb.addEventListener('click', () => selectVRImage(img, container));
      container.appendChild(thumb);
    }
  } catch (err) {
    console.error('loadVRLibrary:', err);
  }
}

/**
 * Select an image from the VR library and load it into the AR scene.
 */
async function selectVRImage(imageData, container) {
  // Update selection highlight
  container.querySelectorAll('.ar-vr-library__thumb').forEach(t => t.classList.remove('selected'));
  const clicked = container.querySelector(`[src="${imageData.thumbnailUrl}"]`);
  if (clicked) clicked.classList.add('selected');

  try {
    const img = await loadImage(imageData.fullUrl);
    state.selectedImage = imageData;
    state.sourceImage = img;

    // Reprocess and load into AR scene
    if (arSession?.isActive()) {
      const dataURL = imageProcessor.getProcessedDataURL(img, state.settings);
      arSession.getRenderer().loadImage(dataURL, state.settings.scale);
      arSession.getRenderer().setOpacity(state.settings.opacity / 100);
      showToast(`Loaded: ${imageData.originalName}`, 'success');
    }
  } catch (err) {
    showToast('Failed to load image', 'error');
  }
}

/**
 * Wire up VR upload and URL buttons.
 */
function wireVRFileManagement() {
  const uploadBtn = document.getElementById('ar-vr-upload-btn');
  const fileInput = document.getElementById('ar-vr-file-input');
  const urlInput = document.getElementById('ar-vr-url-input');
  const urlBtn = document.getElementById('ar-vr-url-btn');

  if (uploadBtn && fileInput) {
    uploadBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      try {
        const formData = new FormData();
        formData.append('image', file);
        const res = await fetch('/api/images/upload', { method: 'POST', body: formData });
        if (!res.ok) throw new Error('Upload failed');
        const imageData = await res.json();
        showToast(`Uploaded: ${imageData.originalName}`, 'success');
        await loadVRLibrary();
        // Auto-select the uploaded image
        const container = document.getElementById('ar-vr-library');
        if (container) selectVRImage(imageData, container);
      } catch (err) {
        showToast('Upload failed: ' + err.message, 'error');
      }
      fileInput.value = '';
    });
  }

  if (urlBtn && urlInput) {
    urlBtn.addEventListener('click', async () => {
      const url = urlInput.value.trim();
      if (!url) return;
      try {
        const img = await loadImage(url);
        state.selectedImage = { id: null, originalName: url.split('/').pop(), width: img.naturalWidth, height: img.naturalHeight, fullUrl: url };
        state.sourceImage = img;
        if (arSession?.isActive()) {
          const dataURL = imageProcessor.getProcessedDataURL(img, state.settings);
          arSession.getRenderer().loadImage(dataURL, state.settings.scale);
          arSession.getRenderer().setOpacity(state.settings.opacity / 100);
          showToast('Image loaded from URL', 'success');
        }
        urlInput.value = '';
      } catch {
        showToast("Can't load URL (CORS). Download and upload instead.", 'error');
      }
    });
  }
}

// Wire VR file management on DOMContentLoaded
document.addEventListener('DOMContentLoaded', wireVRFileManagement);

// Export arSession for use by ar-input.js
export { arSession };
