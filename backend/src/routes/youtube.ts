import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";

export const youtubeRouter = Router();
youtubeRouter.use(requireAuth);

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;

const ALLOWED_YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtube-nocookie.com",
  "youtube-nocookie.com",
]);

export function parseYouTubeInput(
  rawInput: string,
  preferredMode: "auto" | "video" | "playlist" = "auto",
): { kind: "VIDEO" | "PLAYLIST"; youtubeId: string } | null {
  const input = rawInput.trim();
  if (!input) return null;

  // Allow direct ID paste
  if (VIDEO_ID_RE.test(input) && preferredMode !== "playlist") {
    return { kind: "VIDEO", youtubeId: input };
  }
  if (/^(PL|UU|OLAK5uy_|RD|LL|FL)[A-Za-z0-9_-]{8,62}$/.test(input)) {
    return { kind: "PLAYLIST", youtubeId: input };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(input.startsWith("http") ? input : `https://${input}`);
  } catch {
    return null;
  }

  if (!ALLOWED_YT_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
    return null;
  }

  const listParam = parsedUrl.searchParams.get("list") ?? "";
  const vParam = parsedUrl.searchParams.get("v") ?? "";
  const pathParts = parsedUrl.pathname.split("/").filter(Boolean);

  let videoId: string | null = null;
  let playlistId: string | null = null;

  if (PLAYLIST_ID_RE.test(listParam)) {
    playlistId = listParam;
  }

  if (parsedUrl.hostname.toLowerCase() === "youtu.be") {
    if (pathParts[0] && VIDEO_ID_RE.test(pathParts[0])) videoId = pathParts[0];
  } else if (VIDEO_ID_RE.test(vParam)) {
    videoId = vParam;
  } else if (
    (pathParts[0] === "shorts" || pathParts[0] === "embed" || pathParts[0] === "live") &&
    pathParts[1] &&
    VIDEO_ID_RE.test(pathParts[1])
  ) {
    videoId = pathParts[1];
  }

  if (preferredMode === "playlist" && playlistId) {
    return { kind: "PLAYLIST", youtubeId: playlistId };
  }
  if (preferredMode === "video" && videoId) {
    return { kind: "VIDEO", youtubeId: videoId };
  }

  // Auto mode: /playlist URLs or playlist-only URLs become PLAYLIST; watch?v=...&list=... prefers PLAYLIST if path is /playlist else VIDEO unless only list is present
  if (pathParts[0] === "playlist" && playlistId) {
    return { kind: "PLAYLIST", youtubeId: playlistId };
  }
  if (videoId) return { kind: "VIDEO", youtubeId: videoId };
  if (playlistId) return { kind: "PLAYLIST", youtubeId: playlistId };

  return null;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export interface PlaylistVideoItem {
  videoId: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
}

async function fetchPlaylistFeed(playlistId: string): Promise<{
  title: string | null;
  channelName: string | null;
  items: PlaylistVideoItem[];
}> {
  if (!PLAYLIST_ID_RE.test(playlistId)) {
    return { title: null, channelName: null, items: [] };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`, {
      signal: controller.signal,
      headers: { "User-Agent": "movpot-media-server" },
    });
    if (!res.ok) return { title: null, channelName: null, items: [] };
    const xml = await res.text();

    const feedTitleMatch = xml.match(/<feed[^>]*>[\s\S]*?<title>([\s\S]*?)<\/title>/);
    const feedAuthorMatch = xml.match(/<feed[^>]*>[\s\S]*?<author>\s*<name>([\s\S]*?)<\/name>/);

    const items: PlaylistVideoItem[] = [];
    const entryMatches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);
    for (const m of entryMatches) {
      const block = m[1];
      const vid = block.match(/<yt:videoId>([A-Za-z0-9_-]{11})<\/yt:videoId>/)?.[1];
      const title = block.match(/<title>([\s\S]*?)<\/title>/)?.[1];
      const author = block.match(/<name>([\s\S]*?)<\/name>/)?.[1];
      if (vid) {
        items.push({
          videoId: vid,
          title: title ? decodeXmlEntities(title.trim()) : vid,
          channelName: author ? decodeXmlEntities(author.trim()) : "",
          thumbnailUrl: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
        });
      }
    }

    return {
      title: feedTitleMatch ? decodeXmlEntities(feedTitleMatch[1].trim()) : null,
      channelName: feedAuthorMatch ? decodeXmlEntities(feedAuthorMatch[1].trim()) : null,
      items,
    };
  } catch {
    return { title: null, channelName: null, items: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOEmbed(kind: "VIDEO" | "PLAYLIST", youtubeId: string): Promise<{
  title: string | null;
  channelName: string | null;
  thumbnailUrl: string | null;
}> {
  const targetUrl =
    kind === "VIDEO"
      ? `https://www.youtube.com/watch?v=${youtubeId}`
      : `https://www.youtube.com/playlist?list=${youtubeId}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(targetUrl)}`, {
      signal: controller.signal,
      headers: { "User-Agent": "movpot-media-server" },
    });
    if (!res.ok) return { title: null, channelName: null, thumbnailUrl: null };
    const data = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
    return {
      title: typeof data.title === "string" ? data.title.trim() : null,
      channelName: typeof data.author_name === "string" ? data.author_name.trim() : null,
      thumbnailUrl: typeof data.thumbnail_url === "string" ? data.thumbnail_url : null,
    };
  } catch {
    return { title: null, channelName: null, thumbnailUrl: null };
  } finally {
    clearTimeout(timer);
  }
}

const createSchema = z.object({
  url: z.string().min(4).max(500),
  mode: z.enum(["auto", "video", "playlist"]).default("auto"),
  title: z.string().max(160).optional(),
  category: z.string().max(60).optional(),
});

youtubeRouter.get("/", asyncHandler( async (_req, res) => {
  const entries = await prisma.youTubeEntry.findMany({ orderBy: { createdAt: "desc" } });
  res.json(entries);
}));

youtubeRouter.post("/", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }

  const extracted = parseYouTubeInput(parsed.data.url, parsed.data.mode);
  if (!extracted) {
    return res.status(400).json({ error: "Ungültige YouTube-URL oder ID." });
  }

  let title = parsed.data.title?.trim() || "";
  let channelName: string | null = null;
  let thumbnailUrl: string | null =
    extracted.kind === "VIDEO" ? `https://i.ytimg.com/vi/${extracted.youtubeId}/hqdefault.jpg` : null;

  const oembed = await fetchOEmbed(extracted.kind, extracted.youtubeId);
  if (!title && oembed.title) title = oembed.title;
  if (oembed.channelName) channelName = oembed.channelName;
  if (oembed.thumbnailUrl) thumbnailUrl = oembed.thumbnailUrl;

  if (extracted.kind === "PLAYLIST") {
    const feed = await fetchPlaylistFeed(extracted.youtubeId);
    if (!title && feed.title) title = feed.title;
    if (!channelName && feed.channelName) channelName = feed.channelName;
    if (!thumbnailUrl && feed.items[0]?.thumbnailUrl) thumbnailUrl = feed.items[0].thumbnailUrl;
  }

  if (!title) {
    title = extracted.kind === "PLAYLIST" ? `YouTube Playlist (${extracted.youtubeId})` : `YouTube (${extracted.youtubeId})`;
  }

  const entry = await prisma.youTubeEntry.upsert({
    where: { youtubeId: extracted.youtubeId },
    update: {
      kind: extracted.kind,
      title,
      channelName,
      thumbnailUrl,
      category: parsed.data.category?.trim() || null,
    },
    create: {
      kind: extracted.kind,
      youtubeId: extracted.youtubeId,
      title,
      channelName,
      thumbnailUrl,
      category: parsed.data.category?.trim() || null,
    },
  });

  res.status(201).json(entry);
}));

youtubeRouter.delete("/:id", requireAdmin, asyncHandler( async (req, res) => {
  try {
    await prisma.youTubeEntry.delete({ where: { id: req.params.id } });
    res.status(204).end();
  } catch {
    res.status(404).json({ error: "Eintrag nicht gefunden" });
  }
}));

youtubeRouter.get("/playlist-items/:playlistId", asyncHandler( async (req, res) => {
  const { playlistId } = req.params;
  if (!PLAYLIST_ID_RE.test(playlistId)) {
    return res.status(400).json({ error: "Invalid playlist ID" });
  }
  const feed = await fetchPlaylistFeed(playlistId);
  res.json(feed);
}));

youtubeRouter.get("/sponsorblock/:videoId", asyncHandler( async (req, res) => {
  const { videoId } = req.params;
  if (!VIDEO_ID_RE.test(videoId)) {
    return res.status(400).json({ error: "Invalid video ID" });
  }

  const categories = JSON.stringify(["sponsor", "selfpromo", "interaction", "intro", "outro", "preview"]);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const upstream = await fetch(
      `https://sponsor.ajay.app/api/skipSegments?videoID=${encodeURIComponent(videoId)}&categories=${encodeURIComponent(categories)}`,
      {
        signal: controller.signal,
        headers: { "User-Agent": "movpot-adblocker" },
      },
    );
    if (!upstream.ok) {
      // 404 from SponsorBlock simply means no segments have been submitted for this video yet.
      return res.json({ segments: [] });
    }
    const raw = (await upstream.json()) as { segment?: [number, number]; category?: string }[];
    const segments = Array.isArray(raw)
      ? raw
          .filter((s) => Array.isArray(s.segment) && s.segment.length === 2 && typeof s.category === "string")
          .map((s) => ({
            start: Number(s.segment![0]),
            end: Number(s.segment![1]),
            category: s.category!,
          }))
          .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
      : [];
    res.json({ segments });
  } catch {
    res.json({ segments: [] });
  } finally {
    clearTimeout(timer);
  }
}));
