# TraceVR — Product Requirements Document

**Version:** 1.0  
**Date:** April 6, 2026  
**Status:** Ready for Development  
**Target Builder:** Claude Code (autonomous build from this spec)

---

## 1. Product Overview

### 1.1 What Is TraceVR?

TraceVR is a free, self-hosted WebXR application that lets artists overlay reference images onto real-world surfaces through a Meta Quest headset's passthrough cameras. The artist loads an image, adjusts its size and opacity, pins it to a wall/canvas/paper, then physically traces the projected image using real paint, markers, pencils, or any drawing tool.

### 1.2 Why Build This?

Existing tools charge subscriptions for basic features (SketchAR at $9.99/month, Contour paywall), are Quest 3-only (TraceARtist), or require complex sideloading workflows. TraceVR is free, runs in the Quest browser with zero installation, and works on Quest 2, 3, 3S, and Pro.

### 1.3 Core Value Proposition

- **Free forever** — no subscriptions, no account creation, no telemetry
- **Zero install** — runs in the Quest's built-in Meta browser via WebXR
- **Works on Quest 2 and 3** — graceful degradation for Quest 2's grayscale passthrough
- **Self-hosted** — runs from the user's Mac on their local network
- **Transparent backgrounds supported** — PNG alpha is preserved so the real world shows through

### 1.4 Target Users

- Muralists transferring designs to walls
- Fine artists tracing references onto canvas or paper
- Sign painters and lettering artists
- Hobbyists learning to draw by tracing
- Crafters doing DIY projects (painting furniture, stenciling, etc.)

---

## 2. System Architecture

### 2.1 High-Level Architecture

```
┌──────────────────────────────────┐
│  Mac (Local Network Host)        │
│                                  │
│  ┌────────────────────────────┐  │
│  │  Node.js Server (Express)  │  │
│  │  - HTTPS (self-signed)     │  │
│  │  - Static file serving     │  │
│  │  - Image upload API        │  │
│  │  - Image library API       │  │
│  │  Port: 3443 (HTTPS)        │  │
│  └────────────┬───────────────┘  │
│               │                  │
│  ┌────────────┴───────────────┐  │
│  │  /uploads directory        │  │
│  │  Persisted image library   │  │
│  └────────────────────────────┘  │
└──────────────┬───────────────────┘
               │ Wi-Fi (same LAN)
               │ https://192.168.x.x:3443
┌──────────────┴───────────────────┐
│  Meta Quest 2/3 Browser          │
│                                  │
│  ┌────────────────────────────┐  │
│  │  TraceVR Web App (SPA)     │  │
│  │  - Image selection UI      │  │
│  │  - Crop & adjustment tools │  │
│  │  - WebXR AR session        │  │
│  │  - Controller input        │  │
│  │  - Spatial positioning     │  │
│  └────────────────────────────┘  │
└──────────────────────────────────┘
```

### 2.2 Why HTTPS Is Required

WebXR's `immersive-ar` session mode requires a secure context. The Meta Quest browser will refuse to start an AR session over plain HTTP. The server **must** serve over HTTPS, even with a self-signed certificate. The user will accept the browser's certificate warning once, and subsequent visits will work normally.

### 2.3 Why Not Just a Static HTML File?

A single HTML file opened via `file://` does not have a secure context on Quest. Additionally, the image library feature requires server-side storage, and uploading images from the Quest browser requires a server endpoint. The Node.js server is minimal (under 200 lines) and exists solely to provide HTTPS + image storage.

### 2.4 Technology Choices

| Layer | Technology | Rationale |
|-------|-----------|-----------|
| Server | Node.js + Express | Lightweight, trivial to install on Mac, good HTTPS support |
| HTTPS | Self-signed cert via `mkcert` or OpenSSL | WebXR requires secure context; self-signed is fine for LAN |
| Frontend Framework | Vanilla HTML/CSS/JS (no build step) | Keeps it simple; no webpack/vite/bundler complexity |
| 3D Rendering | Three.js (r168+) | Mature WebXR support, handles Quest controller input, good community |
| AR Mode | WebXR `immersive-ar` with `local-floor` reference space | Standard API supported by Quest browser |
| Image Processing | Canvas API (client-side) | Crop, invert, edge-detect all run in-browser with no server dependency |

---

## 3. Feature Requirements

### 3.1 Image Management

#### 3.1.1 Image Upload (from Quest browser)
- **Upload button** in the app UI triggers a standard `<input type="file" accept="image/*">` picker
- Quest browser supports picking from device storage, camera roll, or Files app
- Uploaded images POST to `/api/images/upload` as `multipart/form-data`
- Server stores originals in `./data/images/` with a UUID filename
- Server returns JSON with `{ id, filename, originalName, width, height, url, createdAt }`
- **Maximum file size:** 20MB (reject larger with clear error message)
- **Accepted formats:** PNG, JPG, JPEG, WebP, SVG, GIF (first frame only for GIF)

#### 3.1.2 Image URL Loading
- Text input field where user can paste any image URL
- Client fetches the image directly (no server proxy) using `<img crossOrigin="anonymous">`
- If CORS blocks the load, show a clear message: "This URL doesn't allow cross-origin loading. Try downloading the image first, then upload it."
- Successfully loaded URL images can optionally be saved to the server library via a "Save to Library" button

#### 3.1.3 Image Library
- **GET `/api/images`** returns a JSON array of all stored images with thumbnails
- Library view shows a scrollable grid of thumbnail cards
- Each card shows: thumbnail preview, original filename, dimensions, upload date
- Tap a card to select it for tracing
- Swipe or long-press to delete (with confirmation)
- **DELETE `/api/images/:id`** removes the image file and its thumbnail
- Server generates 300px-wide thumbnails on upload using `sharp` (Node.js library)

#### 3.1.4 Getting Images Onto the Quest
Document these methods clearly in the app's Help section:

1. **Direct upload from Quest browser** — Use the upload button in the app (simplest)
2. **USB transfer** — Connect Quest to Mac via USB, copy images to Quest's Downloads folder, then use the upload picker in the app
3. **Cloud storage** — Open Google Drive / Dropbox / iCloud in a Quest browser tab, download the image, then upload to TraceVR
4. **AirDrop alternative** — From Mac, place images in the server's `./data/images/` folder. They'll appear in the library automatically on next page load
5. **Drag and drop on Mac** — Open `https://localhost:3443` on the Mac's browser to upload images via drag-and-drop, which then appear on Quest

### 3.2 Image Adjustment Tools

All adjustments happen client-side using the Canvas API. The preview updates in real-time.

#### 3.2.1 Crop Controls
- **Preset aspect ratios:** Free, 1:1, 4:3, 3:4, 16:9, 9:16, 2:3, 3:2
- **Manual crop region** defined by four sliders:
  - X Offset (0–100%) — horizontal start position of crop window
  - Y Offset (0–100%) — vertical start position of crop window
  - Width (10–100%) — width of crop region relative to full image
  - Height (10–100%) — height of crop region relative to full image
- When a preset ratio is selected, auto-calculate Width/Height to match the ratio while maximizing the crop area. X/Y offset default to centering.
- **Visual crop overlay** on the preview image showing the active crop region with a darkened surround

#### 3.2.2 Opacity Control
- Range slider: 5%–100%, default 60%
- Preview image updates opacity in real-time
- In AR mode, this sets the initial opacity of the floating image

#### 3.2.3 Scale Control
- Range slider: 0.1m–5.0m, default 1.0m (width of the image in real-world meters)
- Display shows the value in meters with one decimal place
- In AR mode, this sets the initial size of the floating image

#### 3.2.4 Color Inversion
- Toggle switch
- When ON, inverts all RGB values while preserving alpha channel
- Use case: dark line-art on transparent background needs to become white lines when tracing on a dark wall

#### 3.2.5 Outline / Edge Detection Mode
- Toggle switch
- When ON, applies a Sobel-like edge detection filter:
  - Convert to grayscale
  - Compute gradient magnitude for each pixel using 3×3 kernel
  - Threshold at configurable sensitivity (default: 30)
  - Output: edges as opaque black (or white if inverted) on a transparent background
- Preserves alpha: fully transparent input pixels remain transparent
- **Sensitivity slider** (1–100, default 30) — only visible when outline mode is ON
- Lower values = more edges detected (more detail), higher = only strong edges (cleaner outlines)

#### 3.2.6 Brightness / Contrast Adjustment
- Brightness slider: -100 to +100, default 0
- Contrast slider: -100 to +100, default 0
- Applied after crop, before inversion/outline processing

#### 3.2.7 Reset Button
- Single button that resets ALL adjustments to defaults (crop, opacity, scale, invert, outline, brightness, contrast)

### 3.3 AR Tracing Mode (WebXR)

This is the core feature. When the user taps "Enter AR Tracing Mode," the app requests an immersive AR session and renders the prepared image as a floating quad in 3D space overlaid on the passthrough camera feed.

#### 3.3.1 Session Setup
- Request `immersive-ar` session with features: `local-floor`, optionally `hand-tracking`
- Reference space: `local-floor` (places origin at floor level, tracks head position)
- Clear color: `(0, 0, 0, 0)` — fully transparent so passthrough shows through
- Enable alpha blending: `gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)`

#### 3.3.2 Image Rendering
- Render the prepared image (post-crop, post-processing) as a textured quad
- Quad geometry: unit plane scaled to match the user's chosen scale (in meters)
- Aspect ratio preserved: if image is 1920×1080 and scale is 2.0m, the quad is 2.0m wide × 1.125m tall
- Alpha channel fully supported: transparent PNG regions show passthrough behind them
- Initial position: 2 meters in front of the user's head at eye height

#### 3.3.3 Controller Input Mapping

**Left Controller:**
| Input | Action |
|-------|--------|
| Thumbstick X | Move image left/right (strafe) |
| Thumbstick Y | Move image up/down |
| Trigger (index finger) | Hold + thumbstick = fine-adjustment mode (4× slower movement) |
| Grip | Reset image to center (2m in front of current head position) |
| X Button | Toggle outline mode on/off |
| Y Button | Cycle opacity: 25% → 50% → 75% → 100% → 25%... |

**Right Controller:**
| Input | Action |
|-------|--------|
| Thumbstick X | Rotate image (yaw, around Y axis) |
| Thumbstick Y | Push image further / pull closer (depth) |
| Trigger (index finger) | **Pin/Unpin image** — when pinned, all movement controls are locked; image stays fixed in world space regardless of head movement |
| Grip | Scale image: hold grip + right thumbstick Y to scale up/down |
| A Button | Undo last position change (stores up to 10 states) |
| B Button | Open/close in-VR settings panel |

#### 3.3.4 In-VR Settings Panel
When B button is pressed, render a floating UI panel near the user's left hand:
- **Opacity slider** (visual bar, controlled by right thumbstick when panel is open)
- **Scale readout** (current size in meters)
- **Pin status indicator** (locked/unlocked icon)
- **Edge mode toggle**
- **Exit button** (ends AR session, returns to 2D setup UI)
- Panel follows the left controller position so it's always accessible
- Panel disappears when B is pressed again

#### 3.3.5 Visual Feedback
- When image is **unpinned**: render a subtle dashed border around the image quad
- When image is **pinned**: border becomes solid green, brief "LOCKED" text appears then fades
- When **fine-adjustment mode** is active (left trigger held): border turns yellow
- **Crosshair/reticle** in center of view when image is unpinned (helps with aiming)

#### 3.3.6 Session End
- B button long-press (2 seconds) OR dedicated exit button on the in-VR panel
- Returns to the 2D setup UI with all settings preserved
- User can re-enter AR mode without re-uploading or re-adjusting

### 3.4 Quest 2 vs Quest 3 Handling

| Feature | Quest 2 | Quest 3 / 3S / Pro |
|---------|---------|---------------------|
| Passthrough | Grayscale, lower resolution | Full color, high resolution |
| WebXR AR | Supported (since v51 firmware) | Fully supported |
| Hand tracking | Supported but not recommended for this app | Supported |
| Performance | Target 72fps | Target 90fps or 120fps |

- Auto-detect Quest model if possible via `navigator.userAgent` and display appropriate guidance
- Show a persistent reminder for Quest 2 users: "Passthrough is grayscale on Quest 2. Consider high-contrast images for best results."

### 3.5 UI / UX Design

#### 3.5.1 Design Language
- **Dark theme** — the app will primarily be used through the Quest browser, where dark UIs have better readability
- **High contrast controls** — large touch targets (minimum 48px), clear labels
- **Monospace accents** — use a monospace font for technical readouts (dimensions, opacity %, scale meters)
- **Accent color:** `#00E5A0` (bright teal-green), secondary: `#00B8D4`
- **Step-based flow:** Clearly numbered steps (01 → Select Image, 02 → Adjust, 03 → Launch AR)
- **Mobile-first responsive** — the Quest browser renders at approximately a tablet viewport (1024×600 effective CSS pixels)

#### 3.5.2 Layout — Setup Screen (2D)

```
┌─────────────────────────────────────┐
│ [TraceVR logo]          [Help] [⚙]  │ ← Header
├─────────────────────────────────────┤
│ ● WebXR AR ready                    │ ← Status bar
├─────────────────────────────────────┤
│ 01 — SELECT IMAGE                   │
│ ┌─────────────────────────────────┐ │
│ │  📸 Tap to upload or drop image │ │ ← Upload zone
│ │     PNG, JPG, SVG, WebP         │ │
│ └─────────────────────────────────┘ │
│ [paste URL here...        ] [Load]  │
│                                     │
│ ┌──┐ ┌──┐ ┌──┐ ┌──┐ ┌──┐ ┌──┐     │
│ │  │ │  │ │  │ │  │ │  │ │  │     │ ← Image library grid
│ └──┘ └──┘ └──┘ └──┘ └──┘ └──┘     │
├─────────────────────────────────────┤
│ 02 — ADJUST IMAGE                   │
│ ┌─────────────────────────────────┐ │
│ │        [Preview Image]          │ │ ← Checkerboard BG
│ │        with crop overlay        │ │    (shows transparency)
│ └─────────────────────────────────┘ │
│ Crop: [Free][1:1][4:3][16:9]...    │
│ X Offset ━━━━━━━●━━━━━━  42%       │
│ Y Offset ━━━●━━━━━━━━━━  18%       │
│ Width    ━━━━━━━━━━━●━━  80%       │
│ Height   ━━━━━━━━━━━━━●  100%      │
│                                     │
│ Opacity  ━━━━━━●━━━━━━━  60%       │
│ Scale    ━━━━━━━━●━━━━━  1.2m      │
│ Brightness ━━━━━●━━━━━━  0         │
│ Contrast   ━━━━━●━━━━━━  0         │
│                                     │
│ Invert colors          [  toggle ]  │
│ Outline only           [  toggle ]  │
│ └ Sensitivity ━━━●━━━━━  30        │
│                                     │
│ [Reset All]            [Clear]      │
├─────────────────────────────────────┤
│ 03 — LAUNCH AR                      │
│                                     │
│ ┌─────────────────────────────────┐ │
│ │  Controller reference diagram   │ │
│ └─────────────────────────────────┘ │
│                                     │
│ ╔═════════════════════════════════╗ │
│ ║  🥽  Enter AR Tracing Mode     ║ │ ← Primary CTA
│ ╚═════════════════════════════════╝ │
│                                     │
│ ℹ Quest 2: grayscale passthrough   │
└─────────────────────────────────────┘
```

#### 3.5.3 Layout — AR Mode Overlay

Minimal HUD rendered as HTML overlay (not in WebGL):

```
┌─────────────────────────────────────┐
│                                     │
│ ┌──────────┐                        │
│ │ 📌 PINNED │        (top-left)     │ ← Status indicator
│ │ 60% @ 1.2m│                       │
│ └──────────┘                        │
│                                     │
│            (passthrough +           │
│             floating image)         │
│                                     │
│                                     │
│     ┌───┬───┬───┬───┬───┐          │
│     │ ◐ │ ＋ │ − │ 📌│ ✕ │         │ ← Bottom control bar
│     └───┴───┴───┴───┴───┘          │
└─────────────────────────────────────┘
```

### 3.6 Help / Documentation Page

Accessible via a Help button in the header. Rendered as a separate route (`/help`) or an expandable section. Content includes:

- **Quick Start Guide** — 5-step illustrated walkthrough
- **Getting images onto your Quest** — All 5 methods from §3.1.4
- **Controller reference** — Diagram showing all button mappings
- **Troubleshooting:**
  - "AR button is greyed out" → Not on a Quest, or not using HTTPS
  - "Certificate warning" → How to accept self-signed cert
  - "Image won't load from URL" → CORS explanation and workaround
  - "Image drifts after pinning" → Spatial anchor limitations, recalibrate room
  - "Battery draining fast" → Expected behavior, use external battery pack
- **Quest 2 vs Quest 3 differences** — What to expect from each device

---

## 4. Server Specification

### 4.1 Directory Structure

```
tracevr/
├── server.js                  # Express server entry point
├── package.json               # Node.js dependencies
├── setup.sh                   # One-command setup script
├── certs/                     # Auto-generated HTTPS certificates
│   ├── cert.pem
│   └── key.pem
├── data/
│   └── images/                # Uploaded image storage
│       ├── originals/         # Full-size originals
│       └── thumbnails/        # 300px-wide thumbnails
├── public/                    # Static frontend files
│   ├── index.html             # Main SPA
│   ├── css/
│   │   └── app.css            # All styles
│   ├── js/
│   │   ├── app.js             # Main app controller
│   │   ├── image-tools.js     # Canvas-based image processing
│   │   ├── ar-session.js      # WebXR session management
│   │   ├── ar-renderer.js     # Three.js scene, quad, shaders
│   │   ├── ar-input.js        # Controller input handling
│   │   ├── ar-ui.js           # In-VR HUD panels
│   │   └── library.js         # Image library CRUD UI
│   ├── lib/
│   │   └── three.module.js    # Three.js (vendored, no CDN dependency)
│   └── assets/
│       ├── controller-left.svg
│       ├── controller-right.svg
│       └── logo.svg
└── README.md                  # Setup and usage documentation
```

### 4.2 Server Endpoints

#### Static Files
- `GET /` → serves `public/index.html`
- `GET /public/*` → serves static assets

#### Image API
- `GET /api/images` → Returns JSON array of all images in library
  ```json
  [
    {
      "id": "a1b2c3d4",
      "originalName": "dragon-sketch.png",
      "filename": "a1b2c3d4.png",
      "width": 2048,
      "height": 1536,
      "size": 1843200,
      "thumbnailUrl": "/api/images/a1b2c3d4/thumbnail",
      "fullUrl": "/api/images/a1b2c3d4/full",
      "createdAt": "2026-04-06T15:30:00Z"
    }
  ]
  ```
- `POST /api/images/upload` → Multipart file upload, returns image metadata JSON
- `GET /api/images/:id/full` → Serves the full-size original image
- `GET /api/images/:id/thumbnail` → Serves the 300px thumbnail
- `DELETE /api/images/:id` → Deletes original + thumbnail, returns `{ success: true }`

#### System
- `GET /api/status` → Health check, returns `{ status: "ok", version: "1.0.0", imageCount: 12 }`

### 4.3 Server Implementation Notes

```javascript
// Key dependencies
{
  "express": "^4.18",       // HTTP framework
  "multer": "^1.4",         // Multipart file upload handling
  "sharp": "^0.33",         // Image processing (thumbnails, metadata)
  "uuid": "^9.0",           // Unique image IDs
  "cors": "^2.8"            // CORS headers for local dev
}
```

- **HTTPS setup:** Generate self-signed cert at startup if `certs/` is empty. Use OpenSSL via `child_process.execSync`:
  ```bash
  openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem \
    -days 365 -nodes -subj "/CN=tracevr.local" \
    -addext "subjectAltName=IP:192.168.1.100,IP:127.0.0.1,DNS:localhost"
  ```
  The SAN (Subject Alternative Name) **must** include the Mac's LAN IP address. The setup script should auto-detect this and embed it.

- **CORS:** Allow all origins (`*`) since this is a private LAN server. Quest browser needs this.

- **File size limit:** Set multer's `limits.fileSize` to `20 * 1024 * 1024` (20MB).

- **Image metadata:** On upload, use `sharp` to read dimensions, generate thumbnail, and save metadata to a `data/images/index.json` manifest file.

- **No database.** Use a flat JSON manifest file for the image index. Read/write atomically with `fs.writeFileSync`. This is a single-user tool — no concurrency concerns.

### 4.4 Setup Script (`setup.sh`)

This script should be the **only thing the user needs to run.** It handles everything:

```bash
#!/bin/bash
# TraceVR Setup — Run this once on your Mac

# 1. Check Node.js is installed
# 2. npm install
# 3. Detect Mac's LAN IP address (en0 interface)
# 4. Generate self-signed HTTPS certificate with that IP in SAN
# 5. Create data directories
# 6. Print instructions:
#    - URL to open on Quest: https://<LAN_IP>:3443
#    - How to accept the certificate warning
#    - How to add images
```

### 4.5 Start Script

```bash
# package.json scripts
{
  "start": "node server.js",
  "setup": "bash setup.sh"
}
```

Server should print on startup:
```
══════════════════════════════════════════
  TraceVR Server v1.0.0
  
  Local:   https://localhost:3443
  Network: https://192.168.1.42:3443
  
  Open the Network URL on your Meta Quest.
  First visit: accept the certificate warning.
══════════════════════════════════════════
```

---

## 5. Frontend Technical Specification

### 5.1 Module Breakdown

#### `app.js` — Main Controller
- Initializes the app on `DOMContentLoaded`
- Manages app state as a single state object
- Routes between setup view and AR view
- Handles image selection from library or upload
- Coordinates between image-tools and ar-session modules

#### `image-tools.js` — Canvas Processing Pipeline
- Exports a class `ImageProcessor` with methods:
  - `loadFromFile(file)` → returns Promise<HTMLImageElement>
  - `loadFromUrl(url)` → returns Promise<HTMLImageElement>
  - `crop(image, { x, y, w, h })` → returns Canvas
  - `adjustBrightnessContrast(canvas, brightness, contrast)` → mutates canvas
  - `invert(canvas)` → mutates canvas
  - `detectEdges(canvas, threshold)` → returns new Canvas with edge-only output
  - `getProcessedDataURL(image, settings)` → runs full pipeline, returns data URL
- All processing uses OffscreenCanvas where supported, falls back to regular Canvas

#### `ar-session.js` — WebXR Lifecycle
- Exports `ARSession` class:
  - `static async isSupported()` → boolean
  - `async start(imageDataURL, settings)` → starts immersive-ar session
  - `stop()` → ends session, fires `onSessionEnd` callback
  - `onSessionEnd` — callback hook
- Manages the XRSession lifecycle, reference space, and render loop
- Creates and manages the Three.js renderer, scene, and camera

#### `ar-renderer.js` — Three.js Scene Management
- Exports `ARRenderer` class:
  - `constructor(gl, session)` — sets up Three.js WebGLRenderer with existing WebGL context
  - `loadImage(dataURL, widthMeters)` — creates textured quad mesh
  - `setOpacity(value)` — updates material uniform
  - `setPosition(x, y, z)` — moves the quad
  - `setRotation(yaw)` — rotates the quad around Y
  - `setScale(meters)` — scales the quad
  - `setPinned(boolean)` — locks/unlocks position updates
  - `render(frame, refSpace)` — called per-frame from XRSession's rAF
- Uses `THREE.PlaneGeometry` for the image quad
- Custom `ShaderMaterial` with opacity uniform and alpha support
- Transparent background: renderer `alpha: true`, `setClearColor(0x000000, 0)`

#### `ar-input.js` — Controller Handler
- Exports `InputManager` class:
  - `constructor(arRenderer)` — takes reference to renderer for applying transforms
  - `update(session, frame, refSpace)` — called each frame, reads XRInputSources
  - Tracks previous button states to detect press/release (not just held)
  - Applies movement/rotation/scale based on the mapping in §3.3.3
  - Manages undo stack (last 10 transform states)
  - Fires events: `onPin`, `onUnpin`, `onOpacityChange`, `onExit`, `onSettingsToggle`

#### `ar-ui.js` — HUD Overlay
- Manages the HTML overlay that sits on top of the WebXR canvas
- Status indicator (top-left): pin state, opacity, scale
- Bottom control bar: opacity cycle, scale +/-, pin toggle, exit
- Updates reactively based on events from InputManager
- Uses CSS `pointer-events: none` on the overlay container, `pointer-events: auto` on buttons
- AR overlay buttons serve as touch fallbacks for users who find controller mapping difficult

#### `library.js` — Image Library UI
- Fetches image list from `/api/images` on load
- Renders thumbnail grid with lazy loading
- Handles upload (both file picker and drag-drop)
- Handles delete with confirmation modal
- Fires `onImageSelected(imageData)` event when user picks an image

### 5.2 Three.js WebXR Integration Details

```javascript
// Renderer setup (inside ar-renderer.js)
const renderer = new THREE.WebGLRenderer({
  canvas: xrCanvas,
  context: gl,
  alpha: true,
  antialias: true,
});
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setSession(xrSession);
renderer.setClearColor(0x000000, 0); // Transparent for passthrough

// Image quad
const texture = new THREE.TextureLoader().load(dataURL);
texture.colorSpace = THREE.SRGBColorSpace;
const geometry = new THREE.PlaneGeometry(widthMeters, heightMeters);
const material = new THREE.MeshBasicMaterial({
  map: texture,
  transparent: true,
  opacity: initialOpacity,
  side: THREE.DoubleSide,
  depthWrite: false,  // Prevents z-fighting with passthrough
});
const mesh = new THREE.Mesh(geometry, material);
mesh.position.set(0, 1.5, -2); // Eye height, 2m forward
scene.add(mesh);
```

### 5.3 Controller Input — WebXR Gamepad API

Quest controllers expose gamepad data through `XRInputSource.gamepad`:

```javascript
// Button indices for Meta Quest Touch controllers
const BUTTONS = {
  TRIGGER: 0,        // Index finger trigger
  GRIP: 1,           // Side grip
  THUMBSTICK: 3,     // Thumbstick press
  X_OR_A: 4,         // X (left) / A (right)
  Y_OR_B: 5,         // Y (left) / B (right)
};

// Axes
const AXES = {
  THUMBSTICK_X: 2,   // Left/right
  THUMBSTICK_Y: 3,   // Up/down (inverted: push forward = negative)
};
```

**Dead zone:** Apply a 0.15 dead zone on thumbstick axes to prevent drift.

**Movement speeds:**
- Normal translation: 2.0 meters/second (scaled by thumbstick deflection)
- Fine mode (trigger held): 0.5 meters/second
- Rotation: 90°/second
- Scale adjustment: 0.5 meters/second
- Depth (push/pull): 3.0 meters/second

### 5.4 Performance Targets

| Metric | Target | Critical Threshold |
|--------|--------|--------------------|
| Frame rate | 72fps (Quest 2) / 90fps (Quest 3) | Never drop below 60fps |
| Image processing time | < 500ms for 4K image crop+filter | < 2s |
| AR session start | < 1.5s from button press | < 3s |
| Memory usage | < 200MB GPU | < 350MB |
| Image texture size | Max 4096×4096 | Downsample larger images |

**Performance rules:**
- Downsample any image larger than 4096px on either dimension before creating a texture
- Use `THREE.LinearFilter` for minification (not mipmaps — unnecessary for a single quad)
- Disable shadows, fog, and all post-processing
- Render only the single image quad (no other geometry)
- Use `renderer.setPixelRatio(1)` — no supersampling needed for this use case

---

## 6. Hosting & Deployment

### 6.1 First-Time Setup (Mac)

Prerequisites the user must have:
- **macOS** (any recent version)
- **Node.js 18+** (check with `node --version`)
- **Meta Quest 2, 3, 3S, or Pro** on the **same Wi-Fi network** as the Mac

Steps (to be fully automated by `setup.sh`):

1. Clone or download the project
2. Run `bash setup.sh`
3. Script installs npm dependencies
4. Script detects the Mac's LAN IP (via `ipconfig getifaddr en0`)
5. Script generates a self-signed TLS certificate with that IP in the SAN
6. Script creates `data/images/originals/` and `data/images/thumbnails/` directories
7. Script prints the URL to open on Quest

### 6.2 Running the Server

```bash
npm start
```

Server starts on port 3443 (HTTPS). The user opens `https://<MAC_IP>:3443` on their Quest browser.

**First visit on Quest:** The browser will show a certificate warning because the cert is self-signed. The user taps "Advanced" → "Proceed to site". This only needs to happen once (the cert is cached).

### 6.3 Making the Server Always-Available

For users who want the server to run at Mac startup:

```bash
# Create a launchd plist (optional, documented in README)
npm run install-service   # Creates ~/Library/LaunchAgents/com.tracevr.server.plist
npm run uninstall-service # Removes it
```

### 6.4 Firewall Considerations

- macOS will prompt "Allow incoming connections for Node.js?" — user must click Allow
- No port forwarding is needed (LAN only)
- No router configuration required
- If the user's Mac has a firewall enabled, port 3443 must be allowed

### 6.5 IP Address Changes

If the Mac's LAN IP changes (DHCP reassignment), the self-signed certificate becomes invalid for that IP. The setup script should be re-runnable:

```bash
bash setup.sh --regenerate-cert
```

This regenerates the cert with the new IP. Document this in the README.

---

## 7. Testing Requirements

### 7.1 Desktop Browser Testing (Chrome/Firefox)

Even without a Quest, the following should work on a desktop browser:

- Full image upload/library workflow
- All crop and adjustment controls with live preview
- Image processing pipeline (invert, outline, brightness/contrast)
- API endpoints (curl/Postman)
- The "Enter AR" button should be disabled with a clear message explaining why

### 7.2 Quest Browser Testing

| Test Case | Expected Result |
|-----------|----------------|
| Open `https://<IP>:3443` in Quest browser | Page loads, status shows "WebXR AR ready" |
| Upload a PNG with transparency | Transparency preserved in preview (checkerboard visible) |
| Upload a 20MB+ file | Clear error: "File too large (max 20MB)" |
| Select image from library | Preview populates, adjustment controls appear |
| Apply all crop presets | Preview updates correctly for each aspect ratio |
| Toggle invert | Colors invert, alpha preserved |
| Toggle outline mode | Only edges remain, background is transparent |
| Tap "Enter AR Tracing Mode" | Passthrough activates, image visible floating in space |
| Left thumbstick movement | Image moves left/right/up/down smoothly |
| Right thumbstick depth | Image moves closer/further |
| Right trigger to pin | Image locks in place, status shows "PINNED" |
| Move head while pinned | Image stays fixed in world space |
| Y button to cycle opacity | Opacity changes visibly through 4 levels |
| B button to exit | AR session ends, returns to setup UI with settings preserved |
| Re-enter AR after exit | Same image and settings, works without re-upload |

### 7.3 Edge Cases

- Image with no alpha channel (JPG) — should work identically, just no transparency
- Very small image (32×32) — should scale up cleanly with `LINEAR` filtering
- Very large image (8000×6000) — should be downsampled to 4096 max dimension
- SVG file — should rasterize correctly via Image element
- Lost Wi-Fi connection mid-session — AR continues (image is already loaded client-side)
- Server goes down during AR session — AR continues (fully client-side after load)
- Rapid pin/unpin toggling — no jitter or state corruption
- Controller disconnection — graceful handling, image stays at last position

---

## 8. Future Enhancements (Out of Scope for v1)

These are documented for future consideration but should NOT be built in v1:

1. **Spatial Anchors** — Persist pinned image positions across sessions using WebXR Anchor API (not yet widely supported in Quest browser)
2. **Multi-Image Layers** — Load multiple reference images simultaneously, each independently positionable
3. **Virtual Drawing Tools** — Brush/spray paint that creates strokes in 3D space for digital tracing
4. **Save/Export Traced Work** — Screenshot the passthrough + overlay as a combined image
5. **Grid Overlay** — Optional grid lines over the image for traditional grid-transfer method
6. **Image Search Integration** — Search Unsplash/Pexels directly from the app
7. **Collaborative Mode** — Multiple Quest headsets viewing the same pinned image
8. **Hand Tracking Input** — Pinch-to-pin, grab-to-move gestures
9. **Auto Edge Detection from Camera** — Use passthrough feed to detect the surface and auto-align the image to it
10. **Native Unity Port** — For users who need better performance and spatial anchor support

---

## 9. Known Limitations & Constraints

### 9.1 WebXR Limitations on Quest Browser
- No access to raw camera frames (passthrough is compositor-managed)
- Spatial anchors not yet available in WebXR on Quest
- No persistent storage across browser sessions (anchors don't survive page reload)
- Controller haptics may not work in all Quest browser versions

### 9.2 Quest 2 Specific
- Grayscale passthrough only
- Lower passthrough resolution and higher latency than Quest 3
- Slight "fish-eye" distortion near edges of passthrough view
- Passthrough can flicker briefly when AR session starts

### 9.3 Network Dependency
- Quest must be on the same Wi-Fi as the Mac server
- If Wi-Fi drops, the app continues working (it's already loaded) but image library won't refresh
- No offline mode for image library browsing

### 9.4 Image Processing
- Edge detection is a simplified Sobel approximation, not Canny. Results are good but not publication-quality
- Very detailed images may produce noisy edge maps — adjusting the sensitivity threshold helps
- Canvas API processing blocks the main thread. For images over 4K, this may cause a brief UI freeze (< 2 seconds)

---

## 10. Success Criteria

The v1 build is considered complete when:

1. `bash setup.sh && npm start` works on a clean Mac with Node.js installed — zero manual configuration
2. Opening the URL on a Quest 2 or Quest 3 browser shows the full setup UI
3. An image can be uploaded from the Quest, cropped, adjusted, and all processing previews work correctly
4. "Enter AR Tracing Mode" activates passthrough with the processed image floating in space
5. All controller inputs from §3.3.3 work correctly
6. The image can be pinned in place and remains stable when the user moves their head
7. The app maintains 72fps on Quest 2 and 90fps on Quest 3 during AR mode
8. Exiting AR and re-entering preserves all settings
9. The image library persists between sessions (images survive server restart)
10. The README contains enough information for a non-developer artist to get running in under 10 minutes
