// IPTV / M3U playlist import.
//
// Accepts any standard extended M3U playlist (provider lists, iptv-org country
// playlists, self-hosted xTeVe, …). Streams play through the browser: HLS is
// native in Safari and handled by hls.js elsewhere, progressive URLs play as-is.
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

/**
 * First start with an empty IPTV list: connect the public German playlist so the TV page
 * is filled out of the box. Runs in the background, never blocks startup, silently skips
 * when offline. Disable with DISABLE_IPTV_SEED=true (or by deleting the source in Management
 * - it is only added again while no source exists at all).
 */
export async function seedDefaultIptv(): Promise<void> {
  if (process.env.DISABLE_IPTV_SEED === "true" || process.env.DISABLE_DEMO_SEED === "true") return;
  if ((await prisma.iptvSource.count()) > 0) return;
  const url = "https://iptv-org.github.io/iptv/countries/de.m3u";
  const source = await prisma.iptvSource.create({ data: { name: "IPTV-org · Deutschland", url } });
  try {
    await importPlaylist(source.id, await fetchPlaylist(url));
  } catch {
    await prisma.iptvSource.delete({ where: { id: source.id } }).catch(() => {});
  }
}
