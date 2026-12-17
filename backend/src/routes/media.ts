import { limitFfmpeg } from "../services/limiter.js";
import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import { stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import {
  enrichMediaItem,
  ensureLocalPosterFrame,
  looksLikeReleaseName,
  parseMediaName,
} from "../services/metadata.js";
import { ensureImageThumbnail, IMAGE_EXTENSIONS } from "../services/posters.js";
import { collaborativeRecommendations, similarToItem } from "../services/recommendations.js";
import { activeSeasons, seasonScore } from "../services/seasonal.js";
import { listMediaTracks, streamSubtitleVtt } from "../services/subtitles.js";
import { HwAccelMode, QualityPreset, streamTranscoded } from "../services/transcode.js";
import { dispatchWebhook } from "../services/webhooks.js";

export const mediaRouter = Router();
mediaRouter.use(requireAuth);

const SORT_FIELDS = ["title", "addedAt", "durationSec", "sizeBytes", "year", "rating"] as const;
type SortField = (typeof SORT_FIELDS)[number];
const QUALITY_VALUES = new Set<QualityPreset>(["original", "1080p", "720p", "480p", "360p"]);

mediaRouter.get("/", asyncHandler( async (req, res) => {
  const libraryId = typeof req.query.libraryId === "string" ? req.query.libraryId : undefined;
  const genre = typeof req.query.genre === "string" ? req.query.genre : undefined;
  const q = typeof req.query.q === "string" && req.query.q.trim() ? req.query.q.trim() : undefined;
  const sortParam = req.query.sort;
  const sortBy: SortField = SORT_FIELDS.includes(sortParam as SortField) ? (sortParam as SortField) : "title";
  const order = req.query.order === "desc" ? "desc" : "asc";

  const items = await prisma.mediaItem.findMany({
    where: {
      libraryId,
      genre,
      title: q ? { contains: q } : undefined,
    },
    orderBy: { [sortBy]: order },
    include: { progress: { where: { userId: req.user!.userId } }, ratings: { where: { userId: req.user!.userId } } },
  });
  res.json(items.map(serializeItem));
}));

// Titles in this library that list the given person (TMDB cast list or the credit line).
mediaRouter.get("/by-person", asyncHandler( async (req, res) => {
  const name = typeof req.query.name === "string" ? req.query.name.trim().slice(0, 80) : "";
  if (!name) return res.json([]);
  const items = await prisma.mediaItem.findMany({
    where: { OR: [{ castJson: { contains: name } }, { credits: { contains: name } }] },
    orderBy: { title: "asc" },
    take: 200,
    include: { progress: { where: { userId: req.user!.userId } }, ratings: { where: { userId: req.user!.userId } } },
  });
  res.json(items.map(serializeItem));
}));

mediaRouter.get("/genres", asyncHandler( async (_req, res) => {
  const grouped = await prisma.mediaItem.groupBy({
    by: ["genre"],
    _count: { _all: true },
    where: { genre: { not: null } },
    orderBy: { genre: "asc" },
  });
  res.json(grouped.map((g) => ({ genre: g.genre as string, count: g._count._all })));
}));

mediaRouter.get("/random", asyncHandler( async (req, res) => {
  const genre = typeof req.query.genre === "string" ? req.query.genre : undefined;
  const count = await prisma.mediaItem.count({ where: { genre } });
  if (count === 0) return res.status(404).json({ error: "No media available" });
  const item = await prisma.mediaItem.findFirst({
    where: { genre },
    skip: Math.floor(Math.random() * count),
    include: { progress: { where: { userId: req.user!.userId } }, ratings: { where: { userId: req.user!.userId } } },
  });
  res.json(serializeItem(item!));
}));

mediaRouter.get("/recommended", asyncHandler( async (req, res) => {
  const userId = req.user!.userId;
  const watched = await prisma.progress.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: 10,
    include: { mediaItem: { select: { genre: true } } },
  });
  const watchedIds = new Set(watched.map((w) => w.mediaItemId));

  // Likes/dislikes steer recommendations: liked genres (+2 each) rise,
  // disliked genres sink. This is the learning signal from the thumbs.
  const myRatings = await prisma.rating.findMany({
    where: { userId },
    include: { mediaItem: { select: { genre: true } } },
  });
  const dislikedIds = new Set(myRatings.filter((r) => r.value < 0).map((r) => r.mediaItemId));
  const likedIds = new Set(myRatings.filter((r) => r.value > 0).map((r) => r.mediaItemId));

  type ItemWithProgress = Awaited<
    ReturnType<typeof prisma.mediaItem.findMany<{ include: { progress: true } }>>
  >[number];
  let items: ItemWithProgress[] = [];
  const progressInclude = { progress: { where: { userId } } };

  const collaborative = await collaborativeRecommendations(userId, 20);
  if (collaborative.length > 0) {
    const collaborativeItems = await prisma.mediaItem.findMany({
      where: { id: { in: collaborative.map((c) => c.id) } },
      include: progressInclude,
    });
    const byId = new Map(collaborativeItems.map((i) => [i.id, i]));
    items = collaborative
      .map((c) => byId.get(c.id))
      .filter((i): i is ItemWithProgress => !!i && !dislikedIds.has(i.id));
    // Liked titles first (positive signal beats co-watching noise)
    items.sort((a, b) => Number(likedIds.has(b.id)) - Number(likedIds.has(a.id)));
  }

  if (items.length < 10) {
    const genreScores = new Map<string, number>();
    const bump = (genre: string | null, by: number) => {
      if (!genre) return;
      for (const g of genre.split(/[,;/]/).map((x) => x.trim()).filter(Boolean)) {
        genreScores.set(g, (genreScores.get(g) ?? 0) + by);
      }
    };
    for (const w of watched) bump(w.mediaItem.genre, 1);
    for (const r of myRatings) bump(r.mediaItem.genre, r.value > 0 ? 2 : -2);
    const topGenres = [...genreScores.entries()]
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([g]) => g);
    if (topGenres.length > 0) {
      const genreItems = await prisma.mediaItem.findMany({
        where: { genre: { in: topGenres }, id: { notIn: [...watchedIds, ...dislikedIds, ...items.map((i) => i.id)] } },
        take: 20 - items.length,
        include: progressInclude,
      });
      items = [...items, ...genreItems];
    }
  }

  if (items.length < 10) {
    const filler = await prisma.mediaItem.findMany({
      where: { id: { notIn: [...watchedIds, ...dislikedIds, ...items.map((i) => i.id)] } },
      take: 20 - items.length,
      orderBy: { addedAt: "desc" },
      include: progressInclude,
    });
    items = [...items, ...filler];
  }
  res.json(items.map((i) => serializeItem(i)));
}));

mediaRouter.get("/seasonal", asyncHandler( async (req, res) => {
  const userId = req.user!.userId;
  const seasons = activeSeasons();
  if (seasons.length === 0) return res.json({ season: null, items: [] });

  const season = seasons[0];
  const candidates = await prisma.mediaItem.findMany({
    include: { progress: { where: { userId } } },
  });
  const scored = candidates
    .map((item) => ({ item, score: seasonScore(season, `${item.genre ?? ""} ${item.title} ${item.overview ?? ""}`) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);

  res.json({ season: { id: season.id, label: season.label }, items: scored.map((s) => serializeItem(s.item)) });
}));

mediaRouter.get("/continue-watching", asyncHandler( async (req, res) => {
  const entries = await prisma.progress.findMany({
    where: { userId: req.user!.userId, hiddenFromContinue: false },
    orderBy: { updatedAt: "desc" },
    take: 20,
    include: { mediaItem: true },
  });
  const items = entries
    .filter(
      (e) =>
        e.positionSec >= 1 &&
        (!e.mediaItem.durationSec || e.positionSec < e.mediaItem.durationSec * 0.96),
    )
    .map((e) => ({ ...serializeItem(e.mediaItem), progress: [{ positionSec: e.positionSec }] }));
  res.json(items);
}));

mediaRouter.get("/history", asyncHandler( async (req, res) => {
  const entries = await prisma.progress.findMany({
    where: { userId: req.user!.userId },
    orderBy: { updatedAt: "desc" },
    take: 40,
    include: { mediaItem: true },
  });
  const items = entries
    .filter((e) => e.positionSec >= 1)
    .map((e) => ({
      ...serializeItem(e.mediaItem),
      progress: [{ positionSec: e.positionSec }],
      watchedAt: e.updatedAt.toISOString(),
      completed: Boolean(e.mediaItem.durationSec && e.positionSec >= e.mediaItem.durationSec * 0.92),
    }));
  res.json(items);
}));

mediaRouter.delete("/history", asyncHandler( async (req, res) => {
  await prisma.progress.deleteMany({
    where: { userId: req.user!.userId },
  });
  res.status(204).end();
}));

mediaRouter.get("/:id", asyncHandler( async (req, res) => {
  let item = await prisma.mediaItem.findUnique({
    where: { id: req.params.id },
    include: { progress: { where: { userId: req.user!.userId } }, ratings: { where: { userId: req.user!.userId } }, collection: true },
  });
  if (!item) return res.status(404).json({ error: "Not found" });

  // Lazy IMDb enrichment: pre-feature items have no cast/gallery/title yet.
  // Fetch once on first open (fire-and-forget, then re-read next open) so old
  // library entries light up without a rescan. Junk overviews/titles are
  // pruned server-side regardless of provider availability.
  // Enrich once (marker stamped by enrichMediaItem), never per-view.
  const enrichStale = !item.enrichedAt || Date.now() - item.enrichedAt.getTime() > 7 * 24 * 3600_000;
  const needsEnrich =
    enrichStale && ((!item.castJson && !item.cleanTitle) || (item.tmdbId != null && !item.logoUrl));
  if (needsEnrich) {
    void enrichMediaItem(item.id).catch(() => {});
  }
  // GET is read-only for shared metadata: a viewer opening a title must
  // never permanently rewrite title/overview for everyone. Junk-looking
  // values are cleaned in-memory for THIS response only; persistent
  // pruning happens in the scanner/enrichment flows (admin/service side).
  const parsed = parseMediaName(item.title);
  item = {
    ...item,
    title: looksLikeReleaseName(item.title) ? parsed.cleanTitle : item.title,
    overview: looksLikeReleaseName(item.overview) ? null : item.overview,
    cleanTitle: item.cleanTitle ?? parsed.cleanTitle,
  };

  res.json(serializeItem(item));
}));

mediaRouter.get("/:id/similar", asyncHandler( async (req, res) => {
  const current = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  const ids = await similarToItem(req.params.id, 24);
  if (ids.length === 0) return res.json([]);
  const items = await prisma.mediaItem.findMany({ where: { id: { in: ids } } });
  const byId = new Map(items.map((i) => [i.id, i]));
  const currentShowKey = (current?.showName ?? current?.cleanTitle ?? "").trim().toLowerCase();
  const seenShows = new Set<string>();
  if (current && (current.showName || current.seasonNumber != null || current.episodeNumber != null) && currentShowKey) {
    seenShows.add(currentShowKey);
  }
  const ordered: (typeof items)[number][] = [];
  for (const id of ids) {
    const it = byId.get(id);
    if (!it) continue;
    const isEp = Boolean(it.showName || it.seasonNumber != null || it.episodeNumber != null);
    if (isEp) {
      const key = (it.showName ?? it.cleanTitle ?? it.title).trim().toLowerCase();
      if (seenShows.has(key)) continue;
      seenShows.add(key);
    }
    ordered.push(it);
    if (ordered.length >= 12) break;
  }
  res.json(ordered.map((i) => serializeItem(i)));
}));

// Series episodes belonging to the same show, ordered by season & episode
mediaRouter.get("/:id/episodes", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).json({ error: "Not found" });
  const isShowItem = Boolean(item.showName || item.seasonNumber != null || item.episodeNumber != null);
  if (!isShowItem) return res.json({ showName: null, episodes: [], nextEpisode: null });

  const resolvedShowName = (item.showName ?? item.cleanTitle ?? item.title).trim();
  const whereClauses: Record<string, unknown>[] = [];
  if (item.showName) whereClauses.push({ showName: item.showName });
  if (resolvedShowName) whereClauses.push({ showName: resolvedShowName });
  if (item.imdbId) {
    whereClauses.push({
      imdbId: item.imdbId,
      OR: [{ seasonNumber: { not: null } }, { episodeNumber: { not: null } }, { showName: { not: null } }],
    });
  }

  const episodes = await prisma.mediaItem.findMany({
    where: whereClauses.length > 0 ? { OR: whereClauses } : { id: item.id },
    orderBy: [{ seasonNumber: "asc" }, { episodeNumber: "asc" }, { title: "asc" }],
    include: { progress: { where: { userId: req.user!.userId } }, ratings: { where: { userId: req.user!.userId } } },
  });
  const idx = episodes.findIndex((e) => e.id === item.id);
  const nextEpisode = idx >= 0 && idx + 1 < episodes.length ? serializeItem(episodes[idx + 1]) : null;
  res.json({
    showName: resolvedShowName,
    episodes: episodes.map(serializeItem),
    nextEpisode,
  });
}));

// Cached local video-frame poster extracted via ffmpeg
mediaRouter.get("/:id/poster", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).end();
  // Photo libraries: the file itself is the poster.
  const isImage = IMAGE_EXTENSIONS.has(path.extname(item.filePath).toLowerCase());
  const framePath = isImage
    ? await ensureImageThumbnail(item.id, item.filePath)
    : await ensureLocalPosterFrame(item.id, item.filePath, item.durationSec);
  if (!framePath) return res.status(404).end();
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.setHeader("Content-Type", "image/jpeg");
  const posterStream = createReadStream(framePath);
  posterStream.on("error", () => res.destroy());
  res.on("close", () => posterStream.destroy());
  posterStream.pipe(res);
}));

// Full-resolution image for photo libraries (lightbox view)
mediaRouter.get("/:id/image", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).end();
  if (!IMAGE_EXTENSIONS.has(path.extname(item.filePath).toLowerCase())) {
    return res.status(404).json({ error: "Not an image" });
  }
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.sendFile(path.resolve(item.filePath), { headers: { "Content-Type": imageMime(item.filePath) } });
}));

function videoMime(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".webm": return "video/webm";
    case ".mkv": return "video/x-matroska";
    case ".mov": return "video/quicktime";
    case ".avi": return "video/x-msvideo";
    case ".ts": return "video/mp2t";
    default: return "video/mp4";
  }
}

function imageMime(filePath: string): string {
  switch (path.extname(filePath).toLowerCase()) {
    case ".png": return "image/png";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".avif": return "image/avif";
    case ".bmp": return "image/bmp";
    case ".tif":
    case ".tiff": return "image/tiff";
    default: return "image/jpeg";
  }
}

// Lightweight LRU cache for timeline scrubber frame previews
const frameCache = new Map<string, Buffer>();
const MAX_FRAME_CACHE = 180;

function extractPreviewFrame(filePath: string, sec: number): Promise<Buffer | null> {
  return limitFfmpeg(() => new Promise((resolve) => {
    const child = execFile(
      "ffmpeg",
      [
        "-v",
        "error",
        "-ss",
        sec.toFixed(1),
        "-i",
        filePath,
        "-frames:v",
        "1",
        "-vf",
        "scale=240:-2",
        "-q:v",
        "6",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "pipe:1",
      ],
      { encoding: "buffer", maxBuffer: 512 * 1024, timeout: 6000 },
      (err, stdout) => {
        if (err || !stdout || stdout.length < 100) return resolve(null);
        resolve(stdout);
      },
    );
    child.on("error", () => resolve(null));
  }));
}

// Timeline scrubber frame preview (quantized to 1s buckets for instant caching)
mediaRouter.get("/:id/frame", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).end();
  const rawT = Number(req.query.t);
  const clamped = Number.isFinite(rawT) && rawT >= 0 ? Math.min(rawT, item.durationSec ?? rawT) : 0;
  const bucket = Math.max(0, Math.round(clamped));
  const key = `${item.id}:${bucket}`;

  let buf = frameCache.get(key);
  if (!buf) {
    const extracted = await extractPreviewFrame(item.filePath, bucket);
    if (!extracted) return res.status(404).end();
    buf = extracted;
    if (frameCache.size >= MAX_FRAME_CACHE) {
      const oldest = frameCache.keys().next().value;
      if (oldest) frameCache.delete(oldest);
    }
    frameCache.set(key, buf);
  }
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.setHeader("Content-Type", "image/jpeg");
  res.send(buf);
}));

// Audio & subtitle tracks (embedded + sidecar .srt/.vtt)
mediaRouter.get("/:id/tracks", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).json({ error: "Not found" });
  const tracks = await listMediaTracks(item.filePath);
  res.json(tracks);
}));

mediaRouter.get("/:id/subtitles/:trackId", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).json({ error: "Not found" });
  await streamSubtitleVtt(item.filePath, req.params.trackId, res);
}));

// Admin upload sidecar subtitle (.srt / .vtt) next to a media file
const uploadSubSchema = z.object({
  language: z.string().min(2).max(12).regex(/^[a-zA-Z0-9_-]+$/).default("de"),
  format: z.enum(["srt", "vtt"]).default("srt"),
  content: z.string().min(1).max(2_000_000),
});

mediaRouter.post("/:id/subtitles", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = uploadSubSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).json({ error: "Not found" });

  const base = path.basename(item.filePath, path.extname(item.filePath));
  const dest = path.join(path.dirname(item.filePath), `${base}.${parsed.data.language.toLowerCase()}.${parsed.data.format}`);
  await writeFile(dest, parsed.data.content, "utf8");
  res.status(201).json({ fileName: path.basename(dest) });
}));

// Admin 1-click metadata & artwork scraper for one item
mediaRouter.post("/:id/fetch-metadata", requireAdmin, asyncHandler( async (req, res) => {
  const found = await enrichMediaItem(req.params.id);
  const updated = await prisma.mediaItem.findUnique({
    where: { id: req.params.id },
    include: { collection: true },
  });
  if (!updated) return res.status(404).json({ error: "Not found" });
  res.json({ matched: found, item: serializeItem(updated) });
}));

// Direct-play: serve the original file with HTTP range support.
mediaRouter.get("/:id/stream", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).json({ error: "Not found" });

  let fileStat;
  try {
    fileStat = await stat(item.filePath);
  } catch {
    return res.status(404).json({ error: "Media file not found on disk" });
  }
  const range = req.headers.range;

  const pipeFile = (opts?: { start: number; end: number }) => {
    const stream = createReadStream(item.filePath, { ...opts, highWaterMark: 256 * 1024 });
    stream.on("error", () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    res.on("close", () => stream.destroy());
    stream.pipe(res);
  };

  if (!range) {
    void dispatchWebhook("playback.start", { title: item.title, mediaItemId: item.id, mode: "direct" });
    res.writeHead(200, {
      "Content-Length": fileStat.size,
      "Content-Type": videoMime(item.filePath),
      "Accept-Ranges": "bytes",
    });
    pipeFile();
    return;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  const size = fileStat.size;
  let start = NaN;
  let end = NaN;
  if (match && (match[1] !== "" || match[2] !== "")) {
    if (match[1] === "") {
      // Suffix range: last N bytes.
      const n = parseInt(match[2], 10);
      start = Math.max(0, size - n);
      end = size - 1;
    } else {
      start = parseInt(match[1], 10);
      end = match[2] ? Math.min(parseInt(match[2], 10), size - 1) : size - 1;
      // Offene Anfragen ("bytes=0-") nie bis zum Dateiende bedienen: Der Browser holt sonst
      // so viel wie möglich im Voraus (bei NAS = Gigabyte). Stückweise ausliefern, wie es auch Plex/Jellyfin tun.
      if (!match[2]) end = Math.min(end, start + DIRECT_CHUNK_BYTES - 1);
    }
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= size || start > end) {
    res.writeHead(416, { "Content-Range": `bytes */${size}` });
    res.end();
    return;
  }
  const chunkSize = end - start + 1;

  if (start === 0) {
    void dispatchWebhook("playback.start", { title: item.title, mediaItemId: item.id, mode: "direct" });
  }

  res.writeHead(206, {
    "Content-Range": `bytes ${start}-${end}/${size}`,
    "Accept-Ranges": "bytes",
    "Content-Length": chunkSize,
    "Content-Type": videoMime(item.filePath),
  });
  pipeFile({ start, end });
}));

// Transcoded playback with hardware acceleration, quality presets & multi-audio selection.
const DIRECT_CHUNK_BYTES = 12 * 1024 * 1024;

mediaRouter.get("/:id/transcode", asyncHandler( async (req, res) => {
  const item = await prisma.mediaItem.findUnique({ where: { id: req.params.id } });
  if (!item) return res.status(404).json({ error: "Not found" });

  const startSec = req.query.t ? parseFloat(String(req.query.t)) : 0;
  const qParam = typeof req.query.q === "string" ? (req.query.q as QualityPreset) : "original";
  const quality: QualityPreset = QUALITY_VALUES.has(qParam) ? qParam : "original";
  const audioIdx = req.query.audio !== undefined ? parseInt(String(req.query.audio), 10) : 0;
  const settings = await prisma.settings.findUnique({ where: { id: "singleton" }, select: { hwAccel: true } });

  void dispatchWebhook("playback.start", { title: item.title, mediaItemId: item.id, mode: "transcode", quality });

  streamTranscoded(item.filePath, Number.isFinite(startSec) ? startSec : 0, res, {
    quality,
    audioIndex: Number.isInteger(audioIdx) && audioIdx >= 0 ? audioIdx : 0,
    hwAccel: (settings?.hwAccel as HwAccelMode) ?? "auto",
  });
}));

mediaRouter.put("/:id/progress", asyncHandler( async (req, res) => {
  const positionSec = Number(req.body?.positionSec);
  if (!Number.isFinite(positionSec) || positionSec < 0) {
    return res.status(400).json({ error: "positionSec must be a non-negative number" });
  }
  const progress = await prisma.progress.upsert({
    where: { userId_mediaItemId: { userId: req.user!.userId, mediaItemId: req.params.id } },
    update: { positionSec, hiddenFromContinue: false },
    create: { userId: req.user!.userId, mediaItemId: req.params.id, positionSec },
  });
  res.json(progress);
}));

mediaRouter.post("/:id/continue-hide", asyncHandler( async (req, res) => {
  await prisma.progress.updateMany({
    where: { userId: req.user!.userId, mediaItemId: req.params.id },
    data: { hiddenFromContinue: true },
  });
  res.status(204).end();
}));

mediaRouter.delete("/:id/progress", asyncHandler( async (req, res) => {
  await prisma.progress.deleteMany({
    where: { userId: req.user!.userId, mediaItemId: req.params.id },
  });
  res.status(204).end();
}));

const updateSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  genre: z.string().max(120).nullable().optional(),
  overview: z.string().max(2000).nullable().optional(),
  credits: z.string().max(300).nullable().optional(),
  trailerUrl: z.string().url().max(500).nullable().optional(),
  posterUrl: z.string().url().max(500).nullable().optional(),
  year: z.number().int().min(1900).max(2100).nullable().optional(),
  rating: z.number().min(0).max(10).nullable().optional(),
  showName: z.string().max(120).nullable().optional(),
  seasonNumber: z.number().int().min(0).max(99).nullable().optional(),
  episodeNumber: z.number().int().min(0).max(999).nullable().optional(),
});

mediaRouter.patch("/:id", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const item = await prisma.mediaItem.update({ where: { id: req.params.id }, data: parsed.data });
  res.json(serializeItem(item));
}));

mediaRouter.delete("/:id", requireAdmin, asyncHandler( async (req, res) => {
  // Deployed DBs still have RESTRICT FKs on these tables (the Cascade in
  // schema.prisma only applies to fresh installs), so clean up explicitly.
  await prisma.watchRoom.deleteMany({ where: { mediaItemId: req.params.id } });
  await prisma.watchlist.deleteMany({ where: { mediaItemId: req.params.id } });
  await prisma.progress.deleteMany({ where: { mediaItemId: req.params.id } });
  await prisma.rating.deleteMany({ where: { mediaItemId: req.params.id } });
  await prisma.mediaItem.delete({ where: { id: req.params.id } });
  res.status(204).end();
}));

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function serializeItem(item: {
  id: string;
  title: string;
  durationSec: number | null;
  container: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  sizeBytes: bigint | null;
  genre: string | null;
  overview: string | null;
  credits?: string | null;
  trailerUrl: string | null;
  cleanTitle?: string | null;
  originalTitle?: string | null;
  castJson?: string | null;
  galleryJson?: string | null;
  logoUrl?: string | null;
  imdbId?: string | null;
  tmdbId?: number | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  year?: number | null;
  rating?: number | null;
  showName?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  addedAt: Date;
  libraryId: string;
  collectionId?: string | null;
  collection?: { id: string; name: string } | null;
  progress?: { positionSec: number }[];
  ratings?: { value: number }[];
}) {
  const { castJson, galleryJson, ...rest } = item as typeof item & {
    castJson?: string | null;
    galleryJson?: string | null;
  };
  return {
    ...rest,
    cast: parseJsonArray(castJson),
    gallery: parseJsonArray<string>(galleryJson),
    sizeBytes: item.sizeBytes ? item.sizeBytes.toString() : null,
    progress: item.progress ?? [],
    rating_mine: item.ratings?.[0]?.value ?? null,
  };
}
