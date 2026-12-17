#!/usr/bin/env bash
set -euo pipefail

echo ""
echo "  ● movpot — Einfache Docker-Installation für dein Heimnetz"
echo "  ---------------------------------------------------------"
echo ""

if ! command -v docker >/dev/null 2>&1; then
  echo "Fehler: Docker ist noch nicht installiert."
  echo "Installation unter Linux: curl -fsSL https://get.docker.com | sh"
  exit 1
fi

if docker compose version >/dev/null 2>&1; then
  COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE="docker-compose"
else
  echo "Fehler: Docker Compose wurde nicht gefunden."
  exit 1
fi

DEFAULT_MEDIA="./media"
DEFAULT_PORT="1101"

if [ -f .env ]; then
  echo "Vorhandene .env-Datei gefunden — wird wiederverwendet."
else
  read -r -p "Wo liegen deine Filme/Serien? [${DEFAULT_MEDIA}]: " MEDIA_DIR
  MEDIA_DIR="${MEDIA_DIR:-$DEFAULT_MEDIA}"

  read -r -p "Auf welchem Port soll movpot laufen? [${DEFAULT_PORT}]: " MOVPOT_PORT
  MOVPOT_PORT="${MOVPOT_PORT:-$DEFAULT_PORT}"

  if command -v openssl >/dev/null 2>&1; then
    JWT_SECRET="$(openssl rand -hex 32)"
  else
    JWT_SECRET="$(LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 64)"
  fi

  cat > .env <<EOF
MOVPOT_PORT=${MOVPOT_PORT}
MEDIA_DIR=${MEDIA_DIR}
JWT_SECRET=${JWT_SECRET}
TZ=Europe/Berlin
AUTO_SCAN_MINUTES=30
EOF
  chmod 600 .env
  echo "Konfiguration in .env gespeichert."
fi

# Load MOVPOT_PORT & MEDIA_DIR for summary
MOVPOT_PORT="$(grep -E '^MOVPOT_PORT=' .env | tail -n 1 | cut -d= -f2- || echo "${DEFAULT_PORT}")"
MEDIA_DIR="$(grep -E '^MEDIA_DIR=' .env | tail -n 1 | cut -d= -f2- || echo "${DEFAULT_MEDIA}")"
MOVPOT_PORT="${MOVPOT_PORT:-1101}"

mkdir -p ./data
if [ "$MEDIA_DIR" = "./media" ]; then
  mkdir -p ./media/movies ./media/shows
fi

echo ""
echo "Baue und starte movpot im Hintergrund…"
$COMPOSE up -d --build

LAN_IP=""
if command -v hostname >/dev/null 2>&1; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi
if [ -z "$LAN_IP" ] && command -v ipconfig >/dev/null 2>&1; then
  LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
fi
LAN_IP="${LAN_IP:-localhost}"

echo ""
echo "  ✓ movpot läuft!"
echo ""
echo "  Im Browser öffnen:"
echo "    Ersteinrichtung & Admin:  http://${LAN_IP}:${MOVPOT_PORT}/admin"
echo "    Viewer (Filme & Serien):  http://${LAN_IP}:${MOVPOT_PORT}/"
echo ""
echo "  Stoppen:   ${COMPOSE} down"
echo "  Logs:      ${COMPOSE} logs -f"
echo ""
