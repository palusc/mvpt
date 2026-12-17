// IPTV / M3U playlist import.
//
// Accepts any standard extended M3U playlist (provider lists, iptv-org country
// playlists, self-hosted xTeVe, …). Streams play through the browser: HLS is
// native in Safari and handled by hls.js elsewhere, progressive URLs play as-is.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../db.js";

const MAX_PLAYLIST_BYTES = 12 * 1024 * 1024;
const MAX_CHANNELS = 5000;

export interface ParsedM3uChannel {
  name: string;
  url: string;
  logoUrl: string | null;
  groupName: string | null;
  tvgId: string | null;
}

function attr(header: string, name: string): string | null {
  const re = new RegExp(`${name}="([^"]*)"`, "i");
  const m = header.match(re);
  return m ? m[1].trim() || null : null;
}

export function parseM3u(text: string): ParsedM3uChannel[] {
  const lines = text.split(/\r?\n/);
  const out: ParsedM3uChannel[] = [];
  let pending: { name: string; logoUrl: string | null; groupName: string | null; tvgId: string | null } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF")) {
      // #EXTINF:-1 tvg-id="x" tvg-logo="…" group-title="…",Channel Name
      const comma = line.lastIndexOf(",");
      const name = comma >= 0 ? line.slice(comma + 1).trim() : "";
      pending = {
        name: name || "Unbenannter Sender",
        logoUrl: attr(line, "tvg-logo"),
        groupName: attr(line, "group-title"),
        tvgId: attr(line, "tvg-id"),
      };
      continue;
    }

    if (line.startsWith("#")) continue; // #EXTM3U, #EXTVLCOPT, #KODIPROP, …

    if (!pending) continue;
    if (!/^https?:\/\//i.test(line)) {
      pending = null;
      continue;
    }
    out.push({ ...pending, url: line });
    pending = null;
    if (out.length >= MAX_CHANNELS) break;
  }

  return out;
}

export async function fetchPlaylist(url: string): Promise<string> {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Nur http/https-Playlist-Links werden unterstützt.");
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(25_000) }).catch((err) => {
    throw new Error(`Playlist konnte nicht geladen werden: ${err instanceof Error ? err.message : err}`);
  });
  if (!res.ok) throw new Error(`Playlist-Link antwortete mit HTTP ${res.status}`);

  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_PLAYLIST_BYTES) throw new Error("Playlist ist zu groß (max. 12 MB).");

  // Stream with a hard byte cap: chunked responses may lie/absent in content-length,
  // so res.text() would buffer the entire body before any size check (OOM).
  if (!res.body) throw new Error("Playlist konnte nicht geladen werden: kein Antwort-Body");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PLAYLIST_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("Playlist ist zu groß (max. 12 MB).");
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Playlist ist zu groß")) throw err;
    throw new Error(`Playlist konnte nicht geladen werden: ${err instanceof Error ? err.message : err}`);
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  if (!/^#EXTM3U/i.test(text.trimStart())) throw new Error("Datei ist keine M3U-Playlist (kein #EXTM3U-Header).");
  return text;
}

/** Imports (or re-imports) a playlist. Existing rows for this source are replaced atomically. */
export async function importPlaylist(sourceId: string, text: string): Promise<number> {
  const channels = parseM3u(text);
  if (channels.length === 0) throw new Error("Playlist enthält keine abspielbaren Kanäle.");

  await prisma.$transaction([
    prisma.iptvChannel.deleteMany({ where: { sourceId } }),
    prisma.iptvChannel.createMany({
      data: channels.map((c, i) => ({
        sourceId,
        name: c.name,
        url: c.url,
        logoUrl: c.logoUrl,
        groupName: c.groupName,
        tvgId: c.tvgId,
        order: i,
      })),
    }),
    prisma.iptvSource.update({ where: { id: sourceId }, data: { lastImport: new Date() } }),
  ]);

  return channels.length;
}

const DEFAULT_IPTV_NAME = "IPTV-org · Deutschland";
const DEFAULT_IPTV_URL = "https://iptv-org.github.io/iptv/countries/de.m3u";
let seeding: Promise<{ channels: number; error?: string }> | null = null;

/** Offline fallback shipped with the app (backend/assets/iptv-de.m3u). */
function bundledPlaylist(): string | null {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  try {
    return readFileSync(path.resolve(dir, "../../assets/iptv-de.m3u"), "utf8");
  } catch {
    return null;
  }
}

/**
 * IPTV is always there: while no channel exists at all, the public German playlist is
 * connected (downloaded fresh, or the bundled copy when offline). Safe to call often;
 * concurrent calls share one run. Disable with DISABLE_IPTV_SEED=true. Once any channel
 * exists (own sources, deleted default, …) nothing is touched.
 * Resolves to the channel count, or an error text for the UI.
 */
export function seedDefaultIptv(force = false): Promise<{ channels: number; error?: string }> {
  if (!force && process.env.DISABLE_IPTV_SEED === "true") return Promise.resolve({ channels: 0 });
  seeding ??= runSeed().finally(() => {
    seeding = null;
  });
  return seeding;
}

async function runSeed(): Promise<{ channels: number; error?: string }> {
  try {
    const existing = await prisma.iptvChannel.count();
    if (existing > 0) return { channels: existing };
    const source =
      (await prisma.iptvSource.findFirst({ where: { url: DEFAULT_IPTV_URL } })) ??
      (await prisma.iptvSource.create({ data: { name: DEFAULT_IPTV_NAME, url: DEFAULT_IPTV_URL } }));
    let text: string | null = null;
    let fetchError = "";
    try {
      text = await fetchPlaylist(DEFAULT_IPTV_URL);
    } catch (err) {
      fetchError = err instanceof Error ? err.message : String(err);
      text = bundledPlaylist();
    }
    if (!text) return { channels: 0, error: `Senderliste nicht ladbar${fetchError ? `: ${fetchError}` : ""}` };
    const channels = await importPlaylist(source.id, text);
    return { channels };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("[movpot] IPTV-Standardliste konnte nicht eingerichtet werden:", msg);
    return { channels: 0, error: msg };
  }
}
