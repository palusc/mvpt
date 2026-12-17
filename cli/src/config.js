import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export function repoRoot() {
  // cli/src/config.js -> repo root is two levels up.
  return path.resolve(new URL("../..", import.meta.url).pathname);
}

const CONFIG_PATH = () => path.join(repoRoot(), "movpot.config.json");

export function loadConfig() {
  const p = CONFIG_PATH();
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf-8"));
  } catch {
    return null;
  }
}

export function saveConfig(config) {
  writeFileSync(CONFIG_PATH(), JSON.stringify(config, null, 2) + "\n");
}

export function writeBackendEnv(config) {
  const root = repoRoot();
  const mediaAbs = path.resolve(root, config.mediaPath);
  mkdirSync(mediaAbs, { recursive: true });

  const jwtSecret = config.jwtSecret ?? randomBytes(32).toString("hex");
  const env = [
    `DATABASE_URL="file:./dev.db"`,
    `JWT_SECRET="${jwtSecret}"`,
    `PORT=${config.port}`,
    `MEDIA_ROOT="${mediaAbs}"`,
    "",
  ].join("\n");

  writeFileSync(path.join(root, "backend", ".env"), env);
  return jwtSecret;
}

export function writeCaddyfile(config) {
  const root = repoRoot();
  const content = `${config.domain} {\n\treverse_proxy localhost:${config.port}\n}\n`;
  writeFileSync(path.join(root, "Caddyfile"), content);
}
