import { spawnSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Cloudflare Tunnel connects a domain to a server sitting behind a home router with no port
 * forwarding: the server dials *out* to Cloudflare's network, so nothing needs to be
 * reachable from the internet. Cloudflare operates that relay (not us) and it's free — the
 * only requirement is that the domain's DNS is managed by a (free) Cloudflare account.
 */

export function findCloudflared() {
  return spawnSync("cloudflared", ["--version"], { stdio: "ignore" }).status === 0;
}

export function cloudflaredInstallCommand() {
  const platform = os.platform();
  const arch = os.arch();
  if (platform === "darwin") return { cmd: "brew", args: ["install", "cloudflared"], label: "brew install cloudflared" };
  if (platform === "linux") {
    const debArch = arch === "arm64" ? "arm64" : "amd64";
    const script =
      `curl -L --output /tmp/cloudflared.deb https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${debArch}.deb && ` +
      "sudo dpkg -i /tmp/cloudflared.deb && rm -f /tmp/cloudflared.deb";
    return { cmd: "sh", args: ["-c", script], label: "cloudflared herunterladen und installieren" };
  }
  return null; // Windows: point at the docs instead of guessing an installer.
}

export function cloudflaredDir() {
  return path.join(os.homedir(), ".cloudflared");
}

/** `cloudflared tunnel login` writes a cert.pem once the user has authorized in the browser
 * and picked the domain/zone — its presence is how we tell "already logged in" from "not yet". */
export function isLoggedIn() {
  return existsSync(path.join(cloudflaredDir(), "cert.pem"));
}

function parseTunnelId(output) {
  const match = output.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return match ? match[1] : null;
}

/** Looks up an existing tunnel by name via `cloudflared tunnel list`, so re-running setup
 * doesn't try to create a duplicate. */
export function findExistingTunnelId(name) {
  const result = spawnSync("cloudflared", ["tunnel", "list", "--name", name, "-o", "json"], { encoding: "utf-8" });
  if (result.status !== 0 || !result.stdout) return null;
  try {
    const list = JSON.parse(result.stdout);
    return list[0]?.id ?? null;
  } catch {
    return null;
  }
}

/** Creates a new named tunnel and returns its id, or null on failure. Requires being logged
 * in already (isLoggedIn()). */
export function createTunnel(name) {
  const result = spawnSync("cloudflared", ["tunnel", "create", name], { encoding: "utf-8" });
  const output = (result.stdout ?? "") + (result.stderr ?? "");
  if (result.status !== 0) return null;
  return parseTunnelId(output);
}

/** Routes a hostname to the tunnel (creates the CNAME in Cloudflare DNS automatically —
 * no manual DNS record needed at all with Tunnel mode). Returns cloudflared's raw output too:
 * its exit code has been observed to report success (0) even when no record was actually
 * created, so the caller should not trust `ok` alone — verify the record actually exists via
 * a real DNS lookup, and fall back to this output to explain why if it doesn't. */
export function routeDns(name, domain) {
  const result = spawnSync("cloudflared", ["tunnel", "route", "dns", "--overwrite-dns", name, domain], {
    encoding: "utf-8",
  });
  const output = ((result.stdout ?? "") + (result.stderr ?? "")).trim();
  return { ok: result.status === 0, output };
}

export function tunnelConfigPath(root) {
  return path.join(root, "cloudflared.yml");
}

/** The credentials file cloudflared writes for a tunnel it created, needed so `tunnel run`
 * can authenticate without a fresh login. */
export function credentialsPath(tunnelId) {
  return path.join(cloudflaredDir(), `${tunnelId}.json`);
}

export function writeTunnelConfig({ root, tunnelId, domain, port }) {
  const content = [
    `tunnel: ${tunnelId}`,
    `credentials-file: ${credentialsPath(tunnelId)}`,
    `ingress:`,
    `  - hostname: ${domain}`,
    `    service: http://localhost:${port}`,
    `  - service: http_status:404`,
    "",
  ].join("\n");
  mkdirSync(root, { recursive: true });
  writeFileSync(tunnelConfigPath(root), content);
}

/** Starts `cloudflared tunnel run` for the generated config as a background child, logging
 * to cloudflared.log instead of interleaving with the server's own console output. */
export function startTunnel(root, tunnelId) {
  const logPath = path.join(root, "cloudflared.log");
  // A raw createWriteStream() can't be used as a stdio target directly — its underlying file
  // descriptor isn't open yet at that point, and spawn() throws "argument 'stdio' is invalid"
  // synchronously (confirmed against a real run). Opening the fd synchronously first avoids it.
  const fd = openSync(logPath, "a");
  const proc = spawn("cloudflared", ["tunnel", "--config", tunnelConfigPath(root), "run", tunnelId], {
    cwd: root,
    stdio: ["ignore", fd, fd],
  });
  proc.logPath = logPath;
  return proc;
}

export function tunnelConfigExists(root) {
  return existsSync(tunnelConfigPath(root));
}
