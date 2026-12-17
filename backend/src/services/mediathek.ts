// ARD/ZDF Mediathek search via MediathekViewWeb (mediathekviewweb.de).
//
// The public broadcasters publish no stable, documented search API of their own.
// MediathekViewWeb indexes the official ARD/ZDF film list and exposes the same
// direct MP4 URLs the broadcasters' own players use — no scraping, no keys.
// Those URLs are CORS-open and Range-capable, so the browser plays them directly.
const API = "https://mediathekviewweb.de/api/query";
const CACHE_TTL_MS = 5 * 60_000;

export interface MediathekResult {
  id: string;
  title: string;
  topic: string | null;
  channel: string;
  description: string | null;
  durationSec: number | null;
  broadcastDate: string | null;
  websiteUrl: string | null;
  videoUrl: string;
  videoUrlLow: string | null;
}

export interface MediathekSearchResponse {
  results: MediathekResult[];
  total: number;
}

const cache = new Map<string, { ts: number; data: MediathekSearchResponse }>();

function toResult(raw: Record<string, string | number | null>): MediathekResult | null {
  const videoUrl = (raw.url_video_hd as string) || (raw.url_video as string);
  if (!videoUrl) return null;
  const ts = typeof raw.timestamp === "number" ? raw.timestamp : null;
  return {
    id: String(raw.id ?? videoUrl),
    title: String(raw.title ?? "").trim(),
    topic: raw.topic ? String(raw.topic) : null,
    channel: String(raw.channel ?? ""),
    description: raw.description ? String(raw.description) : null,
    durationSec: typeof raw.duration === "number" ? raw.duration : null,
    broadcastDate: ts ? new Date(ts * 1000).toISOString() : null,
    websiteUrl: raw.url_website ? String(raw.url_website) : null,
    videoUrl,
    videoUrlLow: raw.url_video_low ? String(raw.url_video_low) : null,
  };
}

/** Broadcasters included in "public" mode — the German public-service channels. */
const PUBLIC_CHANNELS = ["ARD", "ZDF", "3sat", "arte", "phoenix", "one", "kika", "zdfneo", "zdfinfo"];

export async function searchMediathek(
  query: string,
  opts: { limit?: number; source?: "public" | "all"; channel?: string } = {},
): Promise<MediathekSearchResponse> {
  const q = query.trim();
  if (!q) return { results: [], total: 0 };

  const size = Math.min(60, Math.max(1, opts.limit ?? 24));
  const source = opts.source ?? "public";
  const channel = opts.channel?.trim();

  const cacheKey = `${source}|${channel ?? ""}|${q}|${size}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;

  const body = {
    // MediathekViewWeb ANDs multiple queries: channel + title narrow each other.
    queries: channel
      ? [
          { fields: ["channel"], query: channel },
          { fields: ["title", "topic"], query: q },
        ]
      : [{ fields: ["title", "topic"], query: q }],
    sortBy: "timestamp",
    sortOrder: "desc",
    size,
    offset: 0,
  };

  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`MediathekViewWeb antwortete mit ${res.status}`);

  const json = (await res.json()) as {
    result?: {
      results?: Record<string, string | number | null>[];
      queryInfo?: { totalResults?: number; totalRelation?: string; resultCount?: number };
    };
    err?: unknown;
  };
  if (json.err) throw new Error("MediathekViewWeb lehnte die Anfrage ab");

  const rawResults = json.result?.results ?? [];
  const info = json.result?.queryInfo;
  const parsed = rawResults.map(toResult).filter((r): r is MediathekResult => r !== null);

  const wantsPublic = source === "public" && !channel;
  const results = wantsPublic
    ? parsed.filter((r) => PUBLIC_CHANNELS.some((c) => r.channel.toLowerCase().includes(c.toLowerCase())))
    : parsed;

  // If the broadcaster filter emptied the list, fall back to the unfiltered hits
  // rather than showing the user nothing.
  const filterApplied = wantsPublic && results.length > 0;
  const finalResults = results.length > 0 ? results : parsed;

  const data: MediathekSearchResponse = {
    results: finalResults,
    // queryInfo.totalResults counts the whole index for this term, ignoring our
    // channel filter — only surface it when nothing was filtered.
    total: filterApplied ? finalResults.length : info?.totalResults ?? finalResults.length,
  };
  cache.set(cacheKey, { ts: Date.now(), data });
  return data;
}
