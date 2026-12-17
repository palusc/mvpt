#!/usr/bin/env sh
set -e

DATA_DIR="${DATA_DIR:-/data}"
export DATA_DIR
mkdir -p "$DATA_DIR"

if [ -z "${DATABASE_URL:-}" ]; then
  export DATABASE_URL="file:${DATA_DIR}/movpot.db"
fi

echo "[movpot] Applying database migrations (${DATABASE_URL})..."
/app/node_modules/.bin/prisma migrate deploy --schema=/app/backend/prisma/schema.prisma

exec node /app/backend/dist/index.js
