// image-tools.js — Client-side image processing via Canvas API
// Part of TraceVR: self-hosted WebXR tracing app

/**
 * Helper: create a canvas (OffscreenCanvas when available, else HTMLCanvasElement).
 */
function createCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Helper: if either dimension exceeds maxDim, return a downsampled canvas that
 * fits inside maxDim x maxDim while preserving aspect ratio. Otherwise return
 * a canvas copy at original size.
 */
function downsampleIfNeeded(source, maxDim) {
  // source can be an HTMLImageElement or a Canvas/OffscreenCanvas
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;

  if (sw <= maxDim && sh <= maxDim) {
    return null; // no downsampling needed
  }

  const scale = Math.min(maxDim / sw, maxDim / sh);
  const dw = Math.round(sw * scale);
  const dh = Math.round(sh * scale);
  const canvas = createCanvas(dw, dh);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, dw, dh);
  return canvas;
}

export class ImageProcessor {
  constructor() {
    // No persistent state required — each method is stateless.
  }

  // ------------------------------------------------------------------ loaders

  /**
   * Load an image from a File (or Blob) object.
   * @param {File} file
   * @returns {Promise<HTMLImageElement>}
   */
  async loadFromFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Failed to load image from file'));
      };
      img.src = url;
    });
  }

  /**
   * Load an image from a URL (sets crossOrigin="anonymous" for CORS).
   * @param {string} url
   * @returns {Promise<HTMLImageElement>}
   */
  async loadFromUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () =>
        reject(
          new Error(
            `Failed to load image from URL. The server may not allow cross-origin access (CORS). URL: ${url}`
          )
        );
      img.src = url;
    });
  }

  // --------------------------------------------------------- processing steps

  /**
   * Crop an image (or canvas) to a region specified as percentages.
   * @param {HTMLImageElement|HTMLCanvasElement|OffscreenCanvas} image
   * @param {{ x: number, y: number, w: number, h: number }} params  — each 0-100 (%)
   * @returns {HTMLCanvasElement|OffscreenCanvas}
   */
  crop(image, { x, y, w, h }) {
    const srcW = image.naturalWidth || image.width;
    const srcH = image.naturalHeight || image.height;

    const px = Math.round((x / 100) * srcW);
    const py = Math.round((y / 100) * srcH);
    const pw = Math.round((w / 100) * srcW);
    const ph = Math.round((h / 100) * srcH);

    const canvas = createCanvas(pw, ph);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, px, py, pw, ph, 0, 0, pw, ph);
    return canvas;
  }

  /**
   * Adjust brightness and contrast of a canvas (mutates in place).
   * @param {HTMLCanvasElement|OffscreenCanvas} canvas
   * @param {number} brightness  -100 to 100
   * @param {number} contrast    -100 to 100
   * @returns {HTMLCanvasElement|OffscreenCanvas} the same canvas
   */
  adjustBrightnessContrast(canvas, brightness, contrast) {
    const ctx = canvas.getContext('2d');
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    const bAdj = (brightness * 255) / 100;
    const cFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

    for (let i = 0; i < data.length; i += 4) {
      // R
      data[i] = Math.min(255, Math.max(0, cFactor * (data[i] + bAdj - 128) + 128));
      // G
      data[i + 1] = Math.min(255, Math.max(0, cFactor * (data[i + 1] + bAdj - 128) + 128));
      // B
      data[i + 2] = Math.min(255, Math.max(0, cFactor * (data[i + 2] + bAdj - 128) + 128));
      // Alpha untouched
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }

  /**
   * Invert RGB channels of a canvas (mutates in place). Alpha is preserved.
   * Only pixels with alpha > 0 are inverted.
   * @param {HTMLCanvasElement|OffscreenCanvas} canvas
   * @returns {HTMLCanvasElement|OffscreenCanvas} the same canvas
   */
  invert(canvas) {
    const ctx = canvas.getContext('2d');
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0) {
        data[i] = 255 - data[i];
        data[i + 1] = 255 - data[i + 1];
        data[i + 2] = 255 - data[i + 2];
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }

  /**
   * Sobel-based edge detection. Returns a NEW canvas.
   * Edge pixels → opaque black; non-edge → fully transparent.
   * @param {HTMLCanvasElement|OffscreenCanvas} canvas
   * @param {number} sensitivity 1-100 (default 30). Lower = more edges.
   * @returns {HTMLCanvasElement|OffscreenCanvas}
   */
  detectEdges(canvas, sensitivity = 30) {
    // Optionally downsample for performance on Quest
    let src = canvas;
    let downsampled = false;
    const srcW = canvas.width;
    const srcH = canvas.height;

    if (srcW > 2048 || srcH > 2048) {
      src = downsampleIfNeeded(canvas, 2048);
      if (src) {
        downsampled = true;
      } else {
        src = canvas;
      }
    }

    const w = src.width;
    const h = src.height;
    const ctx = src.getContext('2d');
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    // Build grayscale + alpha arrays
    const gray = new Float32Array(w * h);
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      alpha[i] = data[idx + 3];
      // Luminance
      gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }

    // Map sensitivity (1-100) to threshold.  sensitivity=30 → threshold ≈ 30.
    // Linear mapping: threshold = sensitivity.
    const threshold = sensitivity;

    // Output canvas
    const out = createCanvas(w, h);
    const outCtx = out.getContext('2d');
    const outData = outCtx.createImageData(w, h);
    const od = outData.data;

    // Sobel kernels
    // Gx = [[-1,0,1],[-2,0,2],[-1,0,1]]
    // Gy = [[-1,-2,-1],[0,0,0],[1,2,1]]
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;

        // If this pixel is fully transparent, keep it transparent
        if (alpha[idx] === 0) {
          continue; // od defaults to 0,0,0,0
        }

        // 3x3 neighborhood indices
        const tl = (y - 1) * w + (x - 1);
        const tc = (y - 1) * w + x;
        const tr = (y - 1) * w + (x + 1);
        const ml = y * w + (x - 1);
        const mr = y * w + (x + 1);
        const bl = (y + 1) * w + (x - 1);
        const bc = (y + 1) * w + x;
        const br = (y + 1) * w + (x + 1);

        const gx =
          -gray[tl] + gray[tr] +
          -2 * gray[ml] + 2 * gray[mr] +
          -gray[bl] + gray[br];

        const gy =
          -gray[tl] - 2 * gray[tc] - gray[tr] +
          gray[bl] + 2 * gray[bc] + gray[br];

        const mag = Math.sqrt(gx * gx + gy * gy);

        const outIdx = idx * 4;
        if (mag >= threshold) {
          // Edge pixel: black, fully opaque
          od[outIdx] = 0;
          od[outIdx + 1] = 0;
          od[outIdx + 2] = 0;
          od[outIdx + 3] = 255;
        }
        // else: stays 0,0,0,0 (fully transparent)
      }
    }

    outCtx.putImageData(outData, 0, 0);

    // If we downsampled, scale the output back to the original canvas dimensions
    if (downsampled) {
      const finalCanvas = createCanvas(srcW, srcH);
      const finalCtx = finalCanvas.getContext('2d');
      finalCtx.drawImage(out, 0, 0, srcW, srcH);
      return finalCanvas;
    }

    return out;
  }

  // -------------------------------------------------------------- pipeline

  /**
   * Full processing pipeline → data URL.
   *
   * Pipeline order: crop → brightness/contrast → invert → edge detect.
   *
   * @param {HTMLImageElement} image
   * @param {object} settings
   * @param {number} settings.cropX       0-100 (%)
   * @param {number} settings.cropY       0-100 (%)
   * @param {number} settings.cropW       10-100 (%)
   * @param {number} settings.cropH       10-100 (%)
   * @param {number} settings.brightness  -100 to 100
   * @param {number} settings.contrast    -100 to 100
   * @param {boolean} settings.invert
   * @param {boolean} settings.outline
   * @param {number} settings.edgeSensitivity  1-100
   * @param {number} settings.opacity     5-100 (%) — informational, applied elsewhere
   * @returns {string} data:image/png;base64,...
   */
  getProcessedDataURL(image, settings) {
    // Pre-processing: downsample oversized images to 4096x4096
    let source = image;
    const ds = downsampleIfNeeded(image, 4096);
    if (ds) {
      source = ds;
    }

    // Step 1: Crop
    let canvas = this.crop(source, {
      x: settings.cropX,
      y: settings.cropY,
      w: settings.cropW,
      h: settings.cropH,
    });

    // Step 2: Brightness / Contrast
    if (settings.brightness !== 0 || settings.contrast !== 0) {
      canvas = this.adjustBrightnessContrast(canvas, settings.brightness, settings.contrast);
    }

    // Step 3: Invert
    if (settings.invert) {
      canvas = this.invert(canvas);
    }

    // Step 4: Edge detection
    if (settings.outline) {
      canvas = this.detectEdges(canvas, settings.edgeSensitivity);
    }

    // Return data URL
    // OffscreenCanvas does not have toDataURL — use convertToBlob workaround
    // However, convertToBlob is async. For simplicity (and because the PRD
    // specifies a synchronous return), we draw onto a regular canvas if needed.
    if (typeof canvas.toDataURL === 'function') {
      return canvas.toDataURL('image/png');
    }

    // Fallback: OffscreenCanvas → regular canvas → toDataURL
    const tmp = document.createElement('canvas');
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    tmp.getContext('2d').drawImage(canvas, 0, 0);
    return tmp.toDataURL('image/png');
  }
}
