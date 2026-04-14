const https = require('https');
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const sharp = require('sharp');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = 3443;

// Paths
const DATA_DIR = path.join(__dirname, 'data', 'images');
const ORIGINALS_DIR = path.join(DATA_DIR, 'originals');
const THUMBNAILS_DIR = path.join(DATA_DIR, 'thumbnails');
const MANIFEST_PATH = path.join(DATA_DIR, 'index.json');

// Ensure directories exist
[ORIGINALS_DIR, THUMBNAILS_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// ─── Manifest helpers ───────────────────────────────────────
function loadManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) return [];
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    return [];
  }
}

function saveManifest(images) {
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(images, null, 2));
}

// ─── Drop-in folder scan ────────────────────────────────────
async function scanForUntrackedFiles() {
  const images = loadManifest();
  const trackedFiles = new Set(images.map(img => img.filename));
  const files = fs.readdirSync(ORIGINALS_DIR);
  const validExts = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'];

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!validExts.includes(ext) || trackedFiles.has(file)) continue;

    const filePath = path.join(ORIGINALS_DIR, file);
    const stats = fs.statSync(filePath);
    let width = 0, height = 0;

    try {
      const metadata = await sharp(filePath).metadata();
      width = metadata.width || 0;
      height = metadata.height || 0;

      // Generate thumbnail
      const thumbPath = path.join(THUMBNAILS_DIR, file);
      if (!fs.existsSync(thumbPath)) {
        await sharp(filePath)
          .resize(300, null, { withoutEnlargement: true })
          .toFile(thumbPath);
      }
    } catch (e) {
      console.log(`  Skipping ${file}: ${e.message}`);
      continue;
    }

    const id = path.basename(file, ext);
    images.push({
      id,
      originalName: file,
      filename: file,
      width,
      height,
      size: stats.size,
      thumbnailUrl: `/api/images/${id}/thumbnail`,
      fullUrl: `/api/images/${id}/full`,
      createdAt: stats.mtime.toISOString()
    });
    console.log(`  Added drop-in file: ${file}`);
  }

  saveManifest(images);
}

// ─── Middleware ──────────────────────────────────────────────
app.use(cors());
app.use(express.json());
// Disable caching during development — Quest browser aggressively caches
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  res.set('Surrogate-Control', 'no-store');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// ─── Multer config ──────────────────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
  fileFilter: (req, file, cb) => {
    const allowed = /^image\/(png|jpeg|jpg|webp|svg\+xml|gif)$/;
    if (allowed.test(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Accepted: PNG, JPG, WebP, SVG, GIF'));
    }
  }
});

// ─── API Routes ─────────────────────────────────────────────

// Health check
app.get('/api/status', (req, res) => {
  const images = loadManifest();
  res.json({ status: 'ok', version: '1.0.0', imageCount: images.length });
});

// List all images
app.get('/api/images', (req, res) => {
  res.json(loadManifest());
});

// Upload image
app.post('/api/images/upload', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const id = uuidv4().split('-')[0]; // short UUID
    const ext = path.extname(req.file.originalname).toLowerCase() || '.png';
    const filename = `${id}${ext}`;

    // Get metadata
    const metadata = await sharp(req.file.buffer).metadata();

    // Save original
    const originalPath = path.join(ORIGINALS_DIR, filename);
    fs.writeFileSync(originalPath, req.file.buffer);

    // Generate 300px thumbnail
    const thumbPath = path.join(THUMBNAILS_DIR, filename);
    await sharp(req.file.buffer)
      .resize(300, null, { withoutEnlargement: true })
      .toFile(thumbPath);

    const imageData = {
      id,
      originalName: req.file.originalname,
      filename,
      width: metadata.width || 0,
      height: metadata.height || 0,
      size: req.file.size,
      thumbnailUrl: `/api/images/${id}/thumbnail`,
      fullUrl: `/api/images/${id}/full`,
      createdAt: new Date().toISOString()
    };

    const images = loadManifest();
    images.push(imageData);
    saveManifest(images);

    res.json(imageData);
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Serve full-size original
app.get('/api/images/:id/full', (req, res) => {
  const images = loadManifest();
  const img = images.find(i => i.id === req.params.id);
  if (!img) return res.status(404).json({ error: 'Image not found' });

  const filePath = path.join(ORIGINALS_DIR, img.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File not found' });
  res.sendFile(filePath);
});

// Serve thumbnail
app.get('/api/images/:id/thumbnail', (req, res) => {
  const images = loadManifest();
  const img = images.find(i => i.id === req.params.id);
  if (!img) return res.status(404).json({ error: 'Image not found' });

  const filePath = path.join(THUMBNAILS_DIR, img.filename);
  if (!fs.existsSync(filePath)) {
    // Fallback to original if thumbnail missing
    const origPath = path.join(ORIGINALS_DIR, img.filename);
    if (fs.existsSync(origPath)) return res.sendFile(origPath);
    return res.status(404).json({ error: 'File not found' });
  }
  res.sendFile(filePath);
});

// Delete image
app.delete('/api/images/:id', (req, res) => {
  let images = loadManifest();
  const idx = images.findIndex(i => i.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Image not found' });

  const img = images[idx];

  // Delete files
  const origPath = path.join(ORIGINALS_DIR, img.filename);
  const thumbPath = path.join(THUMBNAILS_DIR, img.filename);
  if (fs.existsSync(origPath)) fs.unlinkSync(origPath);
  if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);

  // Remove from manifest
  images.splice(idx, 1);
  saveManifest(images);

  res.json({ success: true });
});

// ─── Multer error handler ───────────────────────────────────
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File too large (max 20MB)' });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err) {
    return res.status(400).json({ error: err.message });
  }
  next();
});

// Catch-all: serve index.html for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── HTTPS Setup ────────────────────────────────────────────
const certDir = path.join(__dirname, 'certs');
let httpsOptions;

if (fs.existsSync(path.join(certDir, 'cert.pem')) && fs.existsSync(path.join(certDir, 'key.pem'))) {
  httpsOptions = {
    cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
    key: fs.readFileSync(path.join(certDir, 'key.pem'))
  };
} else {
  const { execSync } = require('child_process');
  if (!fs.existsSync(certDir)) fs.mkdirSync(certDir, { recursive: true });
  execSync(`openssl req -x509 -newkey rsa:2048 -keyout "${path.join(certDir, 'key.pem')}" -out "${path.join(certDir, 'cert.pem')}" -days 365 -nodes -subj "/CN=tracevr.local" -addext "subjectAltName=IP:127.0.0.1,DNS:localhost" 2>/dev/null`);
  httpsOptions = {
    cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
    key: fs.readFileSync(path.join(certDir, 'key.pem'))
  };
}

// ─── Detect LAN IP ──────────────────────────────────────────
function getLanIP() {
  const os = require('os');
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

// ─── Start Server ───────────────────────────────────────────
const server = https.createServer(httpsOptions, app);

server.listen(PORT, '0.0.0.0', async () => {
  const lanIP = getLanIP();
  console.log('');
  console.log('══════════════════════════════════════════');
  console.log('  TraceVR Server v1.0.0');
  console.log('');
  console.log(`  Local:   https://localhost:${PORT}`);
  console.log(`  Network: https://${lanIP}:${PORT}`);
  console.log('');
  console.log('  Open the Network URL on your Meta Quest.');
  console.log('  First visit: accept the certificate warning.');
  console.log('══════════════════════════════════════════');
  console.log('');

  // Scan for drop-in files
  await scanForUntrackedFiles();
});
