import { isPrivateResolvedHost } from "./webhooks.js";

/**
 * Real thumbnails for Mediathek items: the broadcasters publish a proper still as
 * <meta property="og:image"> on every video page. Far cheaper and more reliable than
 * grabbing a frame from the video stream.
 */

const TTL_OK_MS = 24 * 60 * 60_000;
const TTL_FAIL_MS = 10 * 60_000;
const MAX_ENTRIES = 400;
const MAX_HTML_BYTES = 400 * 1024;
const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024;
const MAX_PARALLEL = 6;
const HEADERS = (accept: string) => ({ "user-agent": "movpot/1.0", accept, "accept-language": "de-DE,de;q=0.9" });

interface Entry {
  ts: number;
  img: { buf: Buffer; type: string } | null;
}
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Entry["img"]>>();
let active = 0;
const waiters: Array<() => void> = [];

async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= MAX_PARALLEL) await new Promise<void>((r) => waiters.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiters.shift()?.();
  }
}

async function safeFetch(url: URL, accept: string, limit: number): Promise<{ buf: Buffer; type: string } | null> {
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (await isPrivateResolvedHost(url.hostname)) return null;
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: HEADERS(accept),
  }).catch(async () => {
    // Broadcasters redirect (http→https, www). Follow one hop manually after re-checking the target.
    const r = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: HEADERS(accept),
    }).catch(() => null);
    const loc = r?.headers.get("location");
    if (!r || !loc || r.status < 300 || r.status > 399) return null;
    const next = new URL(loc, url);
    if (next.protocol !== "https:" || (await isPrivateResolvedHost(next.hostname))) return null;
    return fetch(next, {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: HEADERS(accept),
    }).catch(() => null);
  });
  if (!res || !res.ok || !res.body) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    chunks.push(Buffer.from(chunk));
    if (size > limit) break;
  }
  return { buf: Buffer.concat(chunks), type: res.headers.get("content-type") ?? "" };
}

function extractOgImage(html: string, base: URL): URL | null {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!/(?:property|name)=["']og:image["']/i.test(tag)) continue;
    const m = tag.match(/content=["']([^"']+)["']/i);
    if (!m) continue;
    const raw = m[1]
      .replace(/&amp;/g, "&")
      .replace(/%7Bwidth%7D|\{width\}/gi, "640");
    try {
      return new URL(raw, base);
    } catch {
      return null;
    }
  }
  return null;
}

async function load(pageUrl: string): Promise<Entry["img"]> {
  const page = new URL(pageUrl);
  const html = await safeFetch(page, "text/html", MAX_HTML_BYTES);
  if (!html) return null;
  const imgUrl = extractOgImage(html.buf.toString("utf8"), page);
  if (!imgUrl) return null;
  const img = await safeFetch(imgUrl, "image/*", MAX_IMAGE_BYTES);
  if (!img || img.buf.length < 500 || img.buf.length >= MAX_IMAGE_BYTES) return null;
  if (!/^image\/(jpeg|png|webp|avif)/i.test(img.type)) return null;
  return { buf: img.buf, type: img.type.split(";")[0] };
}

export function getMediathekImage(pageUrl: string): Promise<Entry["img"]> {
  const hit = cache.get(pageUrl);
  if (hit && Date.now() - hit.ts < (hit.img ? TTL_OK_MS : TTL_FAIL_MS)) return Promise.resolve(hit.img);
  const running = inflight.get(pageUrl);
  if (running) return running;
  const p = slot(() => load(pageUrl))
    .catch(() => null)
    .then((img) => {
      if (cache.size >= MAX_ENTRIES) {
        const oldest = [...cache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
        if (oldest) cache.delete(oldest[0]);
      }
      cache.set(pageUrl, { ts: Date.now(), img });
      return img;
    })
    .finally(() => inflight.delete(pageUrl));
  inflight.set(pageUrl, p);
  return p;
}
