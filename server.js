const https = require('https');
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');

const app = express();
const PORT = 3443;

// CORS — allow all origins (private LAN server)
app.use(cors());

// Parse JSON bodies
app.use(express.json());

// Static files from public/
app.use(express.static(path.join(__dirname, 'public')));

// Placeholder route
app.get('/api/status', (req, res) => {
  res.json({ status: 'ok', version: '1.0.0', imageCount: 0 });
});

// Catch-all: serve index.html for SPA
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Load HTTPS certs
const certDir = path.join(__dirname, 'certs');
let httpsOptions;

if (fs.existsSync(path.join(certDir, 'cert.pem')) && fs.existsSync(path.join(certDir, 'key.pem'))) {
  httpsOptions = {
    cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
    key: fs.readFileSync(path.join(certDir, 'key.pem'))
  };
} else {
  // Generate a placeholder self-signed cert for initial development
  const { execSync } = require('child_process');
  if (!fs.existsSync(certDir)) fs.mkdirSync(certDir, { recursive: true });
  execSync(`openssl req -x509 -newkey rsa:2048 -keyout "${path.join(certDir, 'key.pem')}" -out "${path.join(certDir, 'cert.pem')}" -days 365 -nodes -subj "/CN=tracevr.local" -addext "subjectAltName=IP:127.0.0.1,DNS:localhost" 2>/dev/null`);
  httpsOptions = {
    cert: fs.readFileSync(path.join(certDir, 'cert.pem')),
    key: fs.readFileSync(path.join(certDir, 'key.pem'))
  };
}

// Detect LAN IP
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

const server = https.createServer(httpsOptions, app);

server.listen(PORT, '0.0.0.0', () => {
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
});
