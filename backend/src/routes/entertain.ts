import { execFile } from "node:child_process";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import { fetchPlaylist, importPlaylist, seedDefaultIptv } from "../services/iptv.js";
import { isPrivateResolvedHost } from "../services/webhooks.js";
import { proxyStream } from "../services/streamProxy.js";
import { getMediathekImage } from "../services/mediathekImage.js";
import { browseMediathek, SHOW_QUICKLINKS, searchMediathek } from "../services/mediathek.js";

export const entertainRouter = Router();
entertainRouter.use(requireAuth);

// ---------------------------------------------------------------------------
// Mediathek (ARD / ZDF / 3sat / arte …)
// ---------------------------------------------------------------------------

const searchSchema = z.object({
  q: z.string().trim().max(120).default(""),
  limit: z.coerce.number().int().min(1).max(60).optional(),
  source: z.enum(["public", "all"]).optional(),
  channel: z.string().trim().max(40).optional(),
  topic: z.string().trim().max(80).optional(),
}).refine((v) => v.q.length >= 2 || Boolean(v.topic), { message: "Suchbegriff muss mindestens 2 Zeichen haben." });

entertainRouter.get("/stream-proxy", (req, res) => void proxyStream(req, res));

entertainRouter.get("/mediathek/browse", asyncHandler( async (_req, res) => {
  try {
    res.json({ categories: await browseMediathek(), quicklinks: SHOW_QUICKLINKS });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : "Mediathek nicht erreichbar" });
  }
}));

entertainRouter.get("/mediathek/search", asyncHandler( async (req, res) => {
  const parsed = searchSchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "Suchbegriff muss mindestens 2 Zeichen haben." });
  }
  try {
    res.json(await searchMediathek(parsed.data.q, parsed.data));
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : "Mediathek-Suche fehlgeschlagen" });
  }
}));

// Poster frame for a remote stream (ARD/ZDF MP4 or IPTV HLS) — the browser
// cannot extract one itself, so ffmpeg grabs a still and we cache it in memory.
const posterCache = new Map<string, { ts: number; buf: Buffer | null }>();
const POSTER_TTL_MS = 12 * 60 * 60_000;
const MAX_POSTER_ENTRIES = 200;

function grabPosterFrame(url: string, seekSec = 20): Promise<Buffer | null> {
  const cached = posterCache.get(url);
  if (cached && Date.now() - cached.ts < POSTER_TTL_MS) return Promise.resolve(cached.buf);

  return new Promise((resolve) => {
    const proc = execFile(
      "ffmpeg",
      [
        "-v", "error",
        // SSRF: never follow redirects into a private target ffmpeg would fetch server-side.
        "-max_redirects", "0",
        "-ss", String(seekSec),
        "-i", url,
        // Input option (after -i): keeps http's internal tcp/tls working while
        // blocking file/concat/etc. sub-protocols a playlist/redirect could abuse.
        "-protocol_whitelist", "http,https,tcp,tls,crypto,data,pipe",
        "-frames:v", "1",
        "-vf", "scale=480:-2",
        "-q:v", "5",
        "-f", "image2pipe",
        "-vcodec", "mjpeg",
        "pipe:1",
      ],
      { encoding: "buffer", timeout: 15_000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        const buf = !err && stdinLooksLikeJpeg(stdout) ? (stdout as unknown as Buffer) : null;
        if (posterCache.size >= MAX_POSTER_ENTRIES) {
          const oldest = [...posterCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
          if (oldest) posterCache.delete(oldest[0]);
        }
        posterCache.set(url, { ts: Date.now(), buf });
        resolve(buf);
      },
    );
    proc.on("error", () => resolve(null));
  });
}

function stdinLooksLikeJpeg(data: unknown): boolean {
  const buf = data as Buffer | undefined;
  return Boolean(buf && buf.length > 2 && buf[0] === 0xff && buf[1] === 0xd8);
}

const posterSchema = z.object({
  u: z.string().url().max(2000),
  /** Optional video page; its og:image is preferred over a grabbed frame. */
  s: z.string().url().max(2000).optional(),
  t: z.coerce.number().min(0).max(3600).optional(),
});

entertainRouter.get("/poster", asyncHandler( async (req, res) => {
  const parsed = posterSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Ungültige Poster-URL" });
  let url: URL;
  try {
    url = new URL(parsed.data.u);
  } catch {
    return res.status(400).json({ error: "Ungültige Poster-URL" });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return res.status(400).json({ error: "Nur http/https erlaubt" });
  }
  // SSRF guard: poster frames come from public Mediathek/IPTV hosts only.
  // Resolves hostnames too — a public name pointing at a private IP must not reach ffmpeg.
  if (await isPrivateResolvedHost(url.hostname)) {
    return res.status(400).json({ error: "Unerlaubte Zieladresse" });
  }

  if (parsed.data.s) {
    const img = await getMediathekImage(parsed.data.s);
    if (img) {
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.setHeader("Content-Type", img.type);
      return res.end(img.buf);
    }
  }

  const buf = await grabPosterFrame(url.toString(), parsed.data.t ?? 20);
  if (!buf) return res.status(404).end();
  res.setHeader("Cache-Control", "public, max-age=43200");
  res.setHeader("Content-Type", "image/jpeg");
  res.end(buf);
}));

// ---------------------------------------------------------------------------
// IPTV (M3U playlists)
// ---------------------------------------------------------------------------

// Manual "load default channel list" (empty TV page): same logic as the automatic seed.
entertainRouter.post("/iptv/seed-default", asyncHandler(async (_req, res) => {
  res.json(await seedDefaultIptv(true));
}));

entertainRouter.get("/iptv", asyncHandler( async (req, res) => {
  await seedDefaultIptv();
  const sources = await prisma.iptvSource.findMany({
    orderBy: { createdAt: "asc" },
    include: { _count: { select: { channels: true } } },
  });
  // Provider URLs embed secret tokens/usernames — only admins (same condition as
  // requireAdmin) see them. Viewers need just name/count to pick a source (channels carry play URLs).
  const isAdmin = Boolean(req.user?.isAdmin && req.user?.via !== "device");
  res.json(
    sources.map((s) => ({
      id: s.id,
      name: s.name,
      ...(isAdmin ? { url: s.url } : {}),
      channelCount: s._count.channels,
      lastImport: s.lastImport,
    })),
  );
}));

// Default suggestion shown in the admin form: iptv-org's per-country list.
entertainRouter.get("/iptv/suggested", (_req, res) => {
  res.json({
    name: "IPTV-org · Deutschland",
    url: "https://iptv-org.github.io/iptv/countries/de.m3u",
    note: "Öffentlich gelistete Streams — Verfügbarkeit ändert sich laufend.",
  });
});

entertainRouter.get("/iptv/channels", asyncHandler( async (req, res) => {
  const sourceId = typeof req.query.sourceId === "string" ? req.query.sourceId : undefined;
  const group = typeof req.query.group === "string" ? req.query.group.trim() : undefined;
  const q = typeof req.query.q === "string" ? req.query.q.trim() : undefined;

  const channels = await prisma.iptvChannel.findMany({
    where: {
      ...(sourceId ? { sourceId } : {}),
      ...(group ? { groupName: group } : {}),
      ...(q ? { name: { contains: q } } : {}),
    },
    orderBy: [{ sourceId: "asc" }, { order: "asc" }],
    take: 3000,
  });
  res.json(channels);
}));

const sourceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().trim().url().max(1000).refine((u) => /^https?:\/\//i.test(u), "Nur http/https erlaubt"),
});

entertainRouter.post("/iptv", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = sourceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const source = await prisma.iptvSource.create({ data: parsed.data });
    try {
      const text = await fetchPlaylist(source.url);
      const count = await importPlaylist(source.id, text);
      return res.status(201).json({ id: source.id, name: source.name, channelCount: count });
    } catch (err) {
      await prisma.iptvSource.delete({ where: { id: source.id } }).catch(() => {});
      return res.status(400).json({ error: err instanceof Error ? err.message : "Import fehlgeschlagen" });
    }
  } catch (err) {
    const message = err instanceof Error && err.message.includes("Unique")
      ? "Diese Playlist-URL ist bereits eingetragen."
      : err instanceof Error ? err.message : "Import fehlgeschlagen";
    res.status(400).json({ error: message });
  }
}));

entertainRouter.post("/iptv/:id/reimport", requireAdmin, asyncHandler( async (req, res) => {
  const source = await prisma.iptvSource.findUnique({ where: { id: req.params.id } });
  if (!source) return res.status(404).json({ error: "Quelle nicht gefunden" });
  try {
    const text = await fetchPlaylist(source.url);
    res.json({ channelCount: await importPlaylist(source.id, text) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Import fehlgeschlagen" });
  }
}));

entertainRouter.delete("/iptv/:id", requireAdmin, asyncHandler( async (req, res) => {
  await prisma.iptvSource.delete({ where: { id: req.params.id } }).catch(() => {});
  res.status(204).end();
}));
