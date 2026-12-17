import type { Request, Response } from "express";
import { Readable } from "node:stream";
import { isPrivateResolvedHost } from "./webhooks.js";

const UA = "movpot/1.0";
const MAX_HOPS = 4;
const PLAYLIST_LIMIT = 2 * 1024 * 1024;

async function guardedFetch(rawUrl: string, range?: string): Promise<{ res: globalThis.Response; finalUrl: URL } | null> {
  let url = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!/^https?:$/.test(url.protocol)) return null;
    if (await isPrivateResolvedHost(url.hostname)) return null;
    const res = await fetch(url, {
      redirect: "manual",
      headers: { "user-agent": UA, accept: "*/*", ...(range ? { range } : {}) },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url);
      continue;
    }
    return { res, finalUrl: url };
  }
  return null;
}

function rewritePlaylist(text: string, base: URL, token: string): string {
  const wrap = (ref: string) =>
    `/api/entertain/stream-proxy?u=${encodeURIComponent(new URL(ref, base).toString())}&token=${encodeURIComponent(token)}`;
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith("#")) return line.replace(/URI="([^"]+)"/g, (_m, u: string) => `URI="${wrap(u)}"`);
      return wrap(t);
    })
    .join("\n");
}

/** Relays an external live stream (HLS playlist or segment) so the browser is not blocked by CORS / mixed content. */
export async function proxyStream(req: Request, res: Response): Promise<void> {
  const target = typeof req.query.u === "string" ? req.query.u : "";
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!target) {
    res.status(400).json({ error: "u fehlt" });
    return;
  }
  try {
    const hit = await guardedFetch(target, typeof req.headers.range === "string" ? req.headers.range : undefined);
    if (!hit || !hit.res.ok && hit.res.status !== 206) {
      res.status(502).json({ error: "Stream nicht erreichbar" });
      return;
    }
    const { res: up, finalUrl } = hit;
    const type = up.headers.get("content-type") ?? "";
    const looksPlaylist = /mpegurl/i.test(type) || /\.m3u8?(\?|$)/i.test(finalUrl.pathname + finalUrl.search);
    res.setHeader("Cache-Control", "no-store");
    if (looksPlaylist) {
      const text = (await up.text()).slice(0, PLAYLIST_LIMIT);
      if (text.trimStart().startsWith("#EXTM3U")) {
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
        res.send(rewritePlaylist(text, finalUrl, token));
        return;
      }
      res.status(502).json({ error: "Ungültige Playlist" });
      return;
    }
    res.status(up.status);
    res.setHeader("Content-Type", type || "application/octet-stream");
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = up.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (!up.body) {
      res.end();
      return;
    }
    const stream = Readable.fromWeb(up.body as never);
    res.on("close", () => stream.destroy());
    stream.on("error", () => res.end());
    stream.pipe(res);
  } catch {
    if (!res.headersSent) res.status(502).json({ error: "Stream nicht erreichbar" });
    else res.end();
  }
}
