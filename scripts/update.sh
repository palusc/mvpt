#!/usr/bin/env bash
# movpot aktualisieren (Docker Compose). Aufruf im Projektordner:  bash scripts/update.sh
# Sichert vorher die Datenbank, holt die neue Version und startet den Container neu.
# Datenbank-Migrationen laufen beim Start automatisch.
set -euo pipefail
cd "$(dirname "$0")/.."

if docker compose version >/dev/null 2>&1; then COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then COMPOSE="docker-compose"
else echo "Docker Compose nicht gefunden."; exit 1; fi

echo "● movpot Update"

# 1) Datenbank sichern (die letzten 5 Sicherungen bleiben erhalten)
if ls ./data/movpot.db >/dev/null 2>&1; then
  mkdir -p ./data/backups
  cp ./data/movpot.db "./data/backups/movpot-$(date +%Y%m%d-%H%M%S).db"
  ls -1t ./data/backups/movpot-*.db | tail -n +6 | xargs -r rm -f
  echo "  Datenbank gesichert in ./data/backups"
fi

# 2) Neue Version holen
if [ -d .git ]; then
  git pull --ff-only
fi

# 3) Image bauen bzw. laden und neu starten
if grep -qE '^\s*image:\s*ghcr\.io' docker-compose.yml 2>/dev/null; then
  $COMPOSE pull
  $COMPOSE up -d
else
  $COMPOSE up -d --build
fi

docker image prune -f >/dev/null 2>&1 || true

# 4) Warten bis der Server antwortet
PORT="${MOVPOT_PORT:-$(grep -E '^MOVPOT_PORT=' .env 2>/dev/null | cut -d= -f2 || true)}"
PORT="${PORT:-3000}"
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/tmp/movpot-health.json 2>/dev/null; then
    echo "  Läuft: $(cat /tmp/movpot-health.json)"
    exit 0
  fi
  sleep 2
done
echo "Server antwortet noch nicht — Logs: $COMPOSE logs -f movpot"
exit 1
