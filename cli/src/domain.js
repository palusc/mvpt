import { spawnSync, spawn } from "node:child_process";
import { existsSync, openSync } from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";

/** Looks up this machine's public IP via a plain-text echo service — no dependency, just
 * Node's builtin https — so the setup wizard can tell the user exactly what A-record to
 * create instead of leaving them to figure it out themselves. Best-effort: returns null on
 * any failure (offline, service down) rather than blocking setup on it. */
export function publicIp() {
  return new Promise((resolve) => {
    const req = https.get("https://api.ipify.org", { timeout: 4000 }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve(/^[\d.]+$/.test(body.trim()) ? body.trim() : null));
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

export function findCaddy() {
  const result = spawnSync("caddy", ["version"], { stdio: "ignore" });
  return result.status === 0;
}

/** The exact command to install Caddy for this platform, so the wizard can offer to run it
 * (with confirmation) instead of just pointing at documentation. */
export function caddyInstallCommand() {
  const platform = os.platform();
  if (platform === "darwin") return { cmd: "brew", args: ["install", "caddy"], label: "brew install caddy" };
  if (platform === "linux") {
    // Debian/Ubuntu's officially documented apt repo add + install, as a single shell
    // pipeline — matches what caddyserver.com itself recommends.
    const script =
      "sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl && " +
      "curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg && " +
      "curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list && " +
      "sudo apt-get update && sudo apt-get install -y caddy";
    return { cmd: "sh", args: ["-c", script], label: "set up the official Caddy apt repo + install" };
  }
  return null; // Windows or unknown: no one-liner, point at the docs instead.
}

export function caddyfilePath(root) {
  return path.join(root, "Caddyfile");
}

/** Starts `caddy run` for the generated Caddyfile as a background child, logging its
 * output to caddy.log instead of interleaving with the server's own console output.
 * Returns the child process, or null if caddy isn't installed. */
export function startCaddy(root) {
  if (!findCaddy()) return null;
  const logPath = path.join(root, "caddy.log");
  // openSync avoids the same "argument 'stdio' is invalid" crash a raw createWriteStream()
  // caused in startTunnel() — its fd isn't ready yet at the point spawn() needs it.
  const fd = openSync(logPath, "a");
  const proc = spawn("caddy", ["run", "--config", caddyfilePath(root), "--adapter", "caddyfile"], {
    cwd: root,
    stdio: ["ignore", fd, fd],
  });
  proc.logPath = logPath;
  return proc;
}

export function caddyfileExists(root) {
  return existsSync(caddyfilePath(root));
}
