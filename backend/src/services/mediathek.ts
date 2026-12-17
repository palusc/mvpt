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

/** Variants nobody wants in a browse list: audio description, sign language, trailers. */
const UNWANTED_RE =
  /audiodeskription|audiodescription|hörfassung|hoerfassung|gebärdensprach|gebaerdensprach|mit gebärden|\(ad\)|\(og?mu?\)|\(ov\)|^trailer\b|\btrailer:|vorschau\b/i;

function normalizeKey(r: MediathekResult): string {
  return `${(r.topic ?? "").toLowerCase()}|${r.title
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/\s+/g, " ")
    .trim()}`;
}

/** Drops audio-description/sign-language/trailer variants and de-duplicates by show+title. */
export function cleanResults(list: MediathekResult[]): MediathekResult[] {
  const seen = new Set<string>();
  const out: MediathekResult[] = [];
  for (const r of list) {
    if (UNWANTED_RE.test(r.title) || UNWANTED_RE.test(r.topic ?? "")) continue;
    if (r.durationSec !== null && r.durationSec < 120) continue;
    // Foreign-language arte feeds duplicate the German ones.
    if (/^arte\.(fr|en|es|pl|it)$/i.test(r.channel)) continue;
    const key = normalizeKey(r);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...r, title: r.title.replace(/\s*\((?:Audiodeskription|Hörfassung)\)\s*$/i, "").trim() });
  }
  return out;
}

/** Keeps a row varied: at most `perTopic` entries of the same show. */
export function diversify(list: MediathekResult[], perTopic = 2): MediathekResult[] {
  const counts = new Map<string, number>();
  return list.filter((r) => {
    const k = (r.topic ?? r.title).toLowerCase();
    const n = counts.get(k) ?? 0;
    if (n >= perTopic) return false;
    counts.set(k, n + 1);
    return true;
  });
}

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
  opts: { limit?: number; source?: "public" | "all"; channel?: string; topic?: string } = {},
): Promise<MediathekSearchResponse> {
  const q = query.trim();
  if (!q && !opts.topic?.trim()) return { results: [], total: 0 };

  const size = Math.min(60, Math.max(1, opts.limit ?? 24));
  const source = opts.source ?? "public";
  const channel = opts.channel?.trim();
  const topic = opts.topic?.trim();

  const cacheKey = `${source}|${channel ?? ""}|${topic ?? ""}|${q}|${size}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.data;

  const body = {
    // MediathekViewWeb ANDs multiple queries: channel + title narrow each other.
    queries: [
      ...(channel ? [{ fields: ["channel"], query: channel }] : []),
      ...(topic ? [{ fields: ["topic"], query: topic }] : []),
      ...(q ? [{ fields: topic ? ["title", "topic", "description"] : ["title", "topic"], query: q }] : []),
    ],
    sortBy: "timestamp",
    sortOrder: "desc",
    // Over-sample: unwanted variants (audio description, trailers, duplicates) get dropped afterwards.
    size: Math.min(150, size * 3),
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
  const parsed = cleanResults(rawResults.map(toResult).filter((r): r is MediathekResult => r !== null));

  const wantsPublic = source === "public" && !channel;
  const results = wantsPublic
    ? parsed.filter((r) => PUBLIC_CHANNELS.some((c) => r.channel.toLowerCase().includes(c.toLowerCase())))
    : parsed;

  // If the broadcaster filter emptied the list, fall back to the unfiltered hits
  // rather than showing the user nothing.
  const filterApplied = wantsPublic && results.length > 0;
  const finalResults = (results.length > 0 ? results : parsed).slice(0, size);

  const data: MediathekSearchResponse = {
    results: finalResults,
    // queryInfo.totalResults counts the whole index for this term, ignoring our
    // channel filter — only surface it when nothing was filtered.
    total: filterApplied ? finalResults.length : info?.totalResults ?? finalResults.length,
  };
  cache.set(cacheKey, { ts: Date.now(), data });
  return data;
}


// ---------------------------------------------------------------------------
// Browse by kind of programme (not by broadcaster)
// ---------------------------------------------------------------------------

export interface MediathekCategory {
  id: string;
  label: string;
  items: MediathekResult[];
}

/** Curated search terms per kind of video. The broadcaster is only a side note on each tile. */
const CATEGORY_DEFS: { id: string; label: string; queries: string[] }[] = [
  { id: "krimi", label: "Krimi", queries: ["Tatort", "Polizeiruf 110", "Krimi", "Kommissar"] },
  { id: "film", label: "Filme", queries: ["Spielfilm", "Fernsehfilm", "Komödie", "Drama"] },
  { id: "doku", label: "Dokus", queries: ["Dokumentation", "Reportage", "Die Story", "Terra X"] },
  { id: "wissen", label: "Wissen & Natur", queries: ["Wissen", "Natur", "Planet Erde", "Quarks"] },
  { id: "kinder", label: "Kinder", queries: ["Sendung mit der Maus", "Wissen macht Ah", "Checker", "logo Kindernachrichten"] },
  { id: "comedy", label: "Comedy & Satire", queries: ["Satire", "Comedy", "heute-show", "Kabarett"] },
  { id: "kultur", label: "Kultur & Musik", queries: ["Kulturzeit", "Konzert", "Musik", "Theater"] },
  { id: "geschichte", label: "Geschichte", queries: ["Geschichte", "Terra X", "Zeitgeschichte"] },
  { id: "leben", label: "Garten, Reisen & Genuss", queries: ["MDR Garten", "Gartenzeit", "Reisen", "Landfrauenküche"] },
  { id: "news", label: "Nachrichten & Magazine", queries: ["Tagesschau", "heute journal", "Panorama", "Monitor"] },
];

export const SHOW_QUICKLINKS = [
  "Tatort",
  "Polizeiruf 110",
  "MDR Garten",
  "Sendung mit der Maus",
  "Terra X",
  "heute-show",
  "Kulturzeit",
  "Wissen macht Ah!",
];

let browseCache: { ts: number; data: MediathekCategory[] } | null = null;

export async function browseMediathek(): Promise<MediathekCategory[]> {
  if (browseCache && Date.now() - browseCache.ts < 15 * 60_000) return browseCache.data;

  const cats = await Promise.all(
    CATEGORY_DEFS.map(async (def) => {
      const batches = await Promise.all(
        def.queries.map((q) => searchMediathek(q, { limit: 14 }).then((r) => r.results).catch(() => [])),
      );
      const merged = cleanResults(batches.flat()).sort((a, b) =>
        (b.broadcastDate ?? "").localeCompare(a.broadcastDate ?? ""),
      );
      return { id: def.id, label: def.label, items: diversify(merged, 3).slice(0, 24) };
    }),
  );
  const data = cats.filter((c) => c.items.length > 0);
  if (data.length > 0) browseCache = { ts: Date.now(), data };
  return data;
}
