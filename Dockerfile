# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Copy workspace manifests and Prisma schema first for layer caching
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
COPY admin/package.json ./admin/
COPY backend/prisma ./backend/prisma

RUN npm ci

# Copy source code and build all three workspaces (viewer, management, backend)
COPY backend ./backend
COPY frontend ./frontend
COPY admin ./admin

RUN npm run build

FROM node:22-bookworm-slim AS runtime

WORKDIR /app

# ffmpeg + ffprobe for media metadata scanning and live transcoding,
# openssl for Prisma SQLite engine, curl for container healthcheck.
# NOTE: Debian's ffmpeg has no --enable-libvmaf, so the measured-quality
# (VMAF) optimizer mode is unavailable inside this image and the UI hides it.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg openssl ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/backend/package.json ./backend/
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/backend/prisma ./backend/prisma
COPY --from=builder /app/backend/assets ./backend/assets
COPY --from=builder /app/frontend/dist ./frontend/dist
COPY --from=builder /app/admin/dist ./admin/dist
COPY docker-entrypoint.sh /app/docker-entrypoint.sh
COPY scripts /app/scripts

RUN chmod +x /app/docker-entrypoint.sh \
  && mkdir -p /data /media

LABEL org.opencontainers.image.title="movpot" \
      org.opencontainers.image.description="Self-hosted cinema streaming server with library optimizer" \
      org.opencontainers.image.source="https://github.com/movpot/movpot"

ENV NODE_ENV=production \
    NODE_OPTIONS="--max-old-space-size=512" \
    PORT=1101 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    DATABASE_URL=file:/data/movpot.db \
    MEDIA_ROOT=/media \
    OPTIMIZER_THREADS=0 \
    MAX_UPLOAD_GB=2 \
    DISABLE_DEMO_SEED=true

EXPOSE 1101

VOLUME ["/data", "/media"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-1101}/api/health" || exit 1

ENTRYPOINT ["/app/docker-entrypoint.sh"]
