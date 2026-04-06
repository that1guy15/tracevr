#!/bin/bash
# TraceVR Setup — Run this once on your Mac
# Usage: bash setup.sh [--regenerate-cert]

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

CERT_DIR="$SCRIPT_DIR/certs"
DATA_DIR="$SCRIPT_DIR/data/images"

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RED='\033[0;31m'
NC='\033[0m' # No Color
BOLD='\033[1m'

echo ""
echo -e "${CYAN}══════════════════════════════════════════${NC}"
echo -e "${CYAN}  TraceVR Setup${NC}"
echo -e "${CYAN}══════════════════════════════════════════${NC}"
echo ""

# ─── 1. Check Node.js ───────────────────────────────────────
echo -e "${BOLD}[1/5] Checking Node.js...${NC}"
if ! command -v node &> /dev/null; then
  echo -e "${RED}  ✗ Node.js is not installed.${NC}"
  echo "  Install it from https://nodejs.org (v18 or newer)"
  exit 1
fi

NODE_VERSION=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
  echo -e "${RED}  ✗ Node.js v18+ required (found v$(node -v))${NC}"
  echo "  Update from https://nodejs.org"
  exit 1
fi
echo -e "${GREEN}  ✓ Node.js $(node -v)${NC}"

# ─── 2. Install dependencies ────────────────────────────────
echo -e "${BOLD}[2/5] Installing dependencies...${NC}"
npm install --silent 2>&1 | tail -1
echo -e "${GREEN}  ✓ Dependencies installed${NC}"

# ─── 3. Detect LAN IP ───────────────────────────────────────
echo -e "${BOLD}[3/5] Detecting LAN IP address...${NC}"
LAN_IP=$(ipconfig getifaddr en0 2>/dev/null || echo "")
if [ -z "$LAN_IP" ]; then
  # Try other common interfaces
  LAN_IP=$(ipconfig getifaddr en1 2>/dev/null || echo "")
fi
if [ -z "$LAN_IP" ]; then
  echo -e "${YELLOW}  ⚠ Could not detect LAN IP. Using 127.0.0.1${NC}"
  LAN_IP="127.0.0.1"
else
  echo -e "${GREEN}  ✓ LAN IP: ${LAN_IP}${NC}"
fi

# ─── 4. Generate HTTPS certificate ──────────────────────────
echo -e "${BOLD}[4/5] Setting up HTTPS certificate...${NC}"

REGENERATE=false
if [ "$1" = "--regenerate-cert" ]; then
  REGENERATE=true
fi

if [ -f "$CERT_DIR/cert.pem" ] && [ -f "$CERT_DIR/key.pem" ] && [ "$REGENERATE" = false ]; then
  echo -e "${GREEN}  ✓ Certificate already exists (use --regenerate-cert to recreate)${NC}"
else
  mkdir -p "$CERT_DIR"
  openssl req -x509 -newkey rsa:2048 \
    -keyout "$CERT_DIR/key.pem" \
    -out "$CERT_DIR/cert.pem" \
    -days 365 -nodes \
    -subj "/CN=tracevr.local" \
    -addext "subjectAltName=IP:${LAN_IP},IP:127.0.0.1,DNS:localhost" \
    2>/dev/null
  echo -e "${GREEN}  ✓ Certificate generated for IP: ${LAN_IP}${NC}"
fi

# ─── 5. Create data directories ─────────────────────────────
echo -e "${BOLD}[5/5] Creating data directories...${NC}"
mkdir -p "$DATA_DIR/originals"
mkdir -p "$DATA_DIR/thumbnails"
echo -e "${GREEN}  ✓ Data directories ready${NC}"

# ─── Done ────────────────────────────────────────────────────
echo ""
echo -e "${CYAN}══════════════════════════════════════════${NC}"
echo -e "${CYAN}  Setup complete!${NC}"
echo -e "${CYAN}══════════════════════════════════════════${NC}"
echo ""
echo -e "  ${BOLD}To start the server:${NC}"
echo -e "    npm start"
echo ""
echo -e "  ${BOLD}Open on your Quest browser:${NC}"
echo -e "    ${GREEN}https://${LAN_IP}:3443${NC}"
echo ""
echo -e "  ${BOLD}First visit on Quest:${NC}"
echo -e "    1. You'll see a certificate warning"
echo -e "    2. Tap ${CYAN}Advanced${NC} → ${CYAN}Proceed to site${NC}"
echo -e "    3. This only needs to happen once"
echo ""
echo -e "  ${BOLD}If your IP changes:${NC}"
echo -e "    bash setup.sh --regenerate-cert"
echo ""
