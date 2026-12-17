import { lookup } from "node:dns/promises";
import { readSettings } from "./settings.js";

const BLOCKED_HOSTS = /^(169\.254\.|metadata\.google\.internal|100\.100\.100\.200)/i;

/** True for loopback/private/link-local/metadata hosts (SSRF guard). */
export function isPrivateHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (BLOCKED_HOSTS.test(h)) return true;
  // IPv4-mapped IPv6 (::ffff:a.b.c.d, or ::ffff:hhhh:hhhh after URL normalization) — recurse into IPv4 ranges.
  if (h.startsWith("::ffff:")) {
    const rest = h.slice(7);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(rest)) return isPrivateHost(rest);
    const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
      return isPrivateHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return true; // unparsable mapped form — fail closed
  }
  // IPv6 loopback / unspecified / link-local fe80::/10 / unique-local fc00::/7 / multicast ff00::/8.
  if (h === "::1" || h === "::" || h === "::0") return true;
  const v6 = h.match(/^([0-9a-f]{1,4}):/);
  if (v6) {
    const first = parseInt(v6[1], 16);
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8
    return false; // literal IPv6 that is not in a blocked range — not a hostname to resolve further down
  }
  const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    if (a === 0) return true; // 0.0.0.0/8 "this host on this network"
    if (a === 10 || a === 127) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

/**
 * Async SSRF guard for server-side fetches (e.g. ffmpeg poster grabs): resolves
 * the hostname and rejects if ANY resolved address is private/loopback/link-local.
 * IP literals are validated by the sync check; DNS failures fail closed.
 * ponytail: pre-flight DNS only — a rebinding TOCTOU window remains between lookup
 * and ffmpeg's own connect. Closing it needs ffmpeg pinned to a validated IP
 * (host routing + Host header/TLS SNI), overwrite only if rebinding is a real threat.
 */
export async function isPrivateResolvedHost(hostname: string): Promise<boolean> {
  if (isPrivateHost(hostname)) return true;
  const h = hostname.trim().replace(/^\[|\]$/g, "");
  // IP literals (v4 dotted-quad or v6 containing ':') need no resolution — sync check above decides.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":")) return false;
  try {
    const addrs = await lookup(h, { all: true, verbatim: true });
    if (addrs.length === 0) return true;
    return addrs.some((a) => isPrivateHost(a.address));
  } catch {
    return true; // fail closed: unresolvable hostnames must not reach ffmpeg
  }
}

export function isValidWebhookUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (isPrivateHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Lightweight Jellyfin-style webhook notifier (for Home Assistant, Discord, n8n, etc.).
 * Runs strictly non-blocking with a short timeout so playback/scanning is never delayed.
 */
export async function dispatchWebhook(event: "library.scan" | "playback.start" | "media.added", payload: Record<string, unknown>) {
  try {
    const settings = await readSettings({ webhookUrl: true, siteName: true });
    const url = settings?.webhookUrl?.trim();
    if (!url || !isValidWebhookUrl(url)) return;

    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "movpot-webhook/1.0" },
      body: JSON.stringify({
        event,
        server: settings?.siteName ?? "movpot",
        timestamp: new Date().toISOString(),
        ...payload,
      }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Non-blocking: ignore webhook delivery errors
  }
}
