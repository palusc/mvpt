import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultPrismaDir = path.resolve(__dirname, "../prisma");

/** Version from the root package.json (…/backend/src or …/backend/dist → two levels up). */
export const APP_VERSION: string = (() => {
  for (const rel of ["../../package.json", "../package.json"]) {
    try {
      const v = JSON.parse(readFileSync(path.resolve(__dirname, rel), "utf8")) as { name?: string; version?: string };
      if (v.name === "movpot" && v.version) return v.version;
    } catch {
      // try next candidate
    }
  }
  return "dev";
})();

export const PORT = Number(process.env.PORT ?? 1101);
export const HOST = process.env.HOST?.trim() || "0.0.0.0";

export const DATA_DIR = process.env.DATA_DIR?.trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : defaultPrismaDir;

export function ensureDataDir(): void {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function resolveDatabaseUrl(): string {
  if (process.env.DATABASE_URL?.trim()) {
    return process.env.DATABASE_URL.trim();
  }
  ensureDataDir();
  const dbFile = process.env.DATA_DIR?.trim()
    ? path.join(DATA_DIR, "movpot.db")
    : path.join(defaultPrismaDir, "dev.db");
  const url = `file:${dbFile}`;
  process.env.DATABASE_URL = url;
  return url;
}

export const MEDIA_ROOT = process.env.MEDIA_ROOT?.trim()
  ? path.resolve(process.env.MEDIA_ROOT.trim())
  : null;

export function ensureMediaRoot(): void {
  if (!MEDIA_ROOT || existsSync(MEDIA_ROOT)) return;
  try {
    mkdirSync(MEDIA_ROOT, { recursive: true });
  } catch {
    // Ignore if mounted read-only or parent permissions disallow creation.
  }
}

export function getDefaultBrowseRoot(): string {
  if (MEDIA_ROOT) {
    ensureMediaRoot();
    return MEDIA_ROOT;
  }
  if (existsSync("/media")) return "/media";
  return process.cwd();
}

/**
 * Resolves a user-supplied filesystem path and confines it strictly inside
 * MEDIA_ROOT whenever MEDIA_ROOT is configured.
 */
export function resolveConfinedMediaPath(inputPath?: string): string {
  const trimmed = inputPath?.trim();
  if (MEDIA_ROOT) {
    const resolved = !trimmed
      ? MEDIA_ROOT
      : path.isAbsolute(trimmed)
        ? path.resolve(trimmed)
        : path.resolve(MEDIA_ROOT, trimmed);
    if (resolved !== MEDIA_ROOT && !resolved.startsWith(MEDIA_ROOT + path.sep)) {
      throw new Error(`Path must stay inside MEDIA_ROOT (${MEDIA_ROOT})`);
    }
    return resolved;
  }
  if (!trimmed) return getDefaultBrowseRoot();
  return path.resolve(trimmed);
}

export function parseTrustProxy(): boolean | number | string {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) return "loopback, linklocal, uniquelocal";
  if (raw === "false" || raw === "0") return false;
  if (raw === "true") return true;
  const asNum = Number(raw);
  if (Number.isInteger(asNum) && asNum >= 0) return asNum;
  return raw;
}

export const CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGIN ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
);

export const AUTO_SCAN_MINUTES = Math.max(0, Number(process.env.AUTO_SCAN_MINUTES ?? 0) || 0);

import { randomBytes } from "node:crypto";

/** Persistent JWT secret: env wins, otherwise a file in DATA_DIR (survives restarts). */
export const JWT_SECRET_FILE = path.join(DATA_DIR, "jwt-secret.txt");

export function resolveJwtSecret(): string {
  const fromEnv = process.env.JWT_SECRET?.trim();
  if (fromEnv) return fromEnv;
  try {
    if (existsSync(JWT_SECRET_FILE)) {
      const existing = readFileSync(JWT_SECRET_FILE, "utf8").trim();
      if (existing.length >= 32) return existing;
    }
  } catch { /* fall through to generation */ }
  const generated = randomBytes(32).toString("hex");
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(JWT_SECRET_FILE, generated + "\n", { mode: 0o600 });
  } catch { /* ephemeral fallback still better than crashing */ }
  return generated;
}
