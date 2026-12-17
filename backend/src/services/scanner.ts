import { spawn } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../db.js";
import { lookupOnlineMetadata, looksLikeReleaseName, parseMediaName } from "./metadata.js";
import { IMAGE_EXTENSIONS, probeImageSize } from "./posters.js";
import { readSettings } from "./settings.js";
import { dispatchWebhook } from "./webhooks.js";

const VIDEO_EXTENSIONS = new Set([
  ".mp4", ".mkv", ".avi", ".mov", ".webm", ".m4v",
  ".ts", ".m2ts", ".wmv", ".flv", ".mpg", ".mpeg", ".ogv",
]);

interface Probe {
  durationSec?: number;
  container?: string;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  /** Embedded container metadata (set by mkvpropedit, Handbrake, iTunes-style taggers, …) —
   * used in preference to filename guessing whenever a rip actually carries it. */
  title?: string;
  genre?: string;
  overview?: string;
  /** TMDB/IMDb ids embedded by taggers (e.g. FUN_TMDB / FUN_IMDB) — exact-match hints. */
  tmdbId?: number;
  imdbId?: string;
  /** "show"/"series"/"album" tag: the strongest possible signal that a file belongs to a
   * named franchise, since it's asserted by whoever tagged the file rather than inferred. */
  seriesTag?: string;
}

function readTag(tags: Record<string, string> | undefined, name: string): string | undefined {
  if (!tags) return undefined;
  const key = Object.keys(tags).find((k) => k.toLowerCase() === name);
  const value = key ? tags[key] : undefined;
  return value?.trim() || undefined;
}

function ffprobe(filePath: string): Promise<Probe> {
  return new Promise((resolve) => {
    const args = [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ];
    const proc = spawn("ffprobe", args);
    let out = "";
    proc.stdout.on("data", (chunk) => (out += chunk));
    proc.on("error", () => resolve({}));
    proc.on("close", () => {
      try {
        const data = JSON.parse(out);
        const videoStream = data.streams?.find((s: any) => s.codec_type === "video");
        const audioStream = data.streams?.find((s: any) => s.codec_type === "audio");
        const tags = data.format?.tags;
        resolve({
          durationSec: data.format?.duration ? parseFloat(data.format.duration) : undefined,
          container: data.format?.format_name,
          videoCodec: videoStream?.codec_name,
          audioCodec: audioStream?.codec_name,
          width: videoStream?.width,
          height: videoStream?.height,
          title: readTag(tags, "title"),
          genre: readTag(tags, "genre"),
          overview: readTag(tags, "synopsis") ?? readTag(tags, "description") ?? readTag(tags, "comment"),
          tmdbId: (() => {
            const n = Number(readTag(tags, "FUN_TMDB") ?? readTag(tags, "tmdb") ?? readTag(tags, "tmdb_id"));
            return Number.isFinite(n) && n > 0 ? n : undefined;
          })(),
          imdbId: readTag(tags, "FUN_IMDB") ?? readTag(tags, "imdb") ?? readTag(tags, "imdb_id"),
          seriesTag: readTag(tags, "show") ?? readTag(tags, "series") ?? readTag(tags, "album"),
        });
      } catch {
        resolve({});
      }
    });
  });
}

function titleFromFilename(fileName: string): string {
  const base = fileName.replace(path.extname(fileName), "");
  return base
    .replace(/[._]/g, " ")
    .replace(/\b(1080p|720p|2160p|4k|x264|x265|hevc|web-?dl|bluray|brrip|yify)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const KNOWN_GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Thriller",
  "Western",
];

/**
 * Auto-tags a genre without any online metadata source: prefers a library
 * subfolder named after a known genre (e.g. movies/Action/Foo.mp4), then
 * falls back to a keyword match against the filename itself.
 */
function detectGenre(libraryRoot: string, filePath: string): string | undefined {
  const relative = path.relative(libraryRoot, filePath);
  const segments = relative.split(path.sep);
  if (segments.length > 1) {
    const folder = segments[0];
    const match = KNOWN_GENRES.find((g) => g.toLowerCase() === folder.toLowerCase());
    if (match) return match;
  }
  const haystack = path.basename(filePath).toLowerCase();
  return KNOWN_GENRES.find((g) => haystack.includes(g.toLowerCase()));
}

const LEADING_ARTICLES = /^(the|a|an|der|die|das|ein|eine)\s+/i;
const EDITION_SUFFIXES =
  /\b(extended|unrated|theatrical|director'?s cut|remastered|special edition|anniversary edition|uncut|uncensored)\b/gi;

/** Lowercases, drops articles/edition tags/connector words ("&"/"and", since "Fast Furious",
 * "Fast and Furious" and "Fast & Furious" are the same franchise spelled three ways) and
 * punctuation — the shared normalization the franchise heuristic and tag grouping build on. */
export function normalizeTitle(title: string): string {
  return title
    .replace(EDITION_SUFFIXES, " ")
    .replace(LEADING_ARTICLES, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\band\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Reduces a title to a comparable "franchise key" so that e.g. "Fast &
 * Furious 6 (2013)" and "Fast and Furious 7 2015" collapse to the same key,
 * without any online metadata source: strips a trailing release year, then a
 * trailing sequel indicator (arabic or roman numeral, optionally preceded by
 * "Part"/"Teil"/"Chapter"/"Vol"), then normalizes the rest.
 */
export function collectionKey(title: string): string {
  let s = title.trim();
  s = s.replace(/\(?\b(19|20)\d{2}\)?\s*$/, "").trim();
  s = s.replace(/\b(part|teil|chapter|vol(ume)?)\s+(?=\S+$)/i, "").trim();
  s = s.replace(/\s+(\d{1,2}|[ivxlcdm]{1,6})$/i, "").trim();
  return normalizeTitle(s);
}

const wordEquivalent = (w: string) => (w.toLowerCase() === "&" ? "and" : w.toLowerCase());

export function deriveCollectionName(titles: string[]): string {
  const wordLists = titles.map((t) =>
    t
      .replace(/\(?\b(19|20)\d{2}\)?\s*$/, "")
      .trim()
      .split(/\s+/),
  );
  const shortest = Math.min(...wordLists.map((w) => w.length));
  const common: string[] = [];
  for (let i = 0; i < shortest; i++) {
    const word = wordLists[0][i];
    if (wordLists.every((w) => wordEquivalent(w[i] ?? "") === wordEquivalent(word))) {
      common.push(word);
    } else {
      break;
    }
  }
  const base = common.join(" ").trim();
  return base ? `${base} Reihe` : titles[0];
}

/**
 * Groups a library's items into auto-detected collections ("Filmreihen").
 * Two independent, additive signals feed the same grouping, re-evaluated
 * from scratch against whatever is actually in the library on every scan —
 * nothing is asserted by hand:
 *
 *  1. An embedded "show"/"series"/"album" tag (`seriesTag`), when a rip
 *     actually carries one — the strongest signal, since it was explicitly
 *     asserted by whoever tagged the file rather than guessed from a name.
 *  2. A franchise-key heuristic over the title for everything else (see
 *     `collectionKey`).
 *
 * A collection is only (re-)created once at least two items actually share
 * a signal, so a single unrelated title never spawns a spurious "series".
 */
export async function groupIntoCollections(libraryId: string): Promise<void> {
  const items = await prisma.mediaItem.findMany({ where: { libraryId } });

  const tagGroups = new Map<string, { name: string; items: typeof items }>();
  const heuristicGroups = new Map<string, typeof items>();
  const taggedIds = new Set<string>();

  for (const item of items) {
    // Series episodes belong to a TV show (seasons & episodes), never a movie collection ("Filmreihe").
    if (item.showName || item.seasonNumber != null || item.episodeNumber != null) {
      taggedIds.add(item.id);
      continue;
    }
    if (item.seriesTag) {
      const key = normalizeTitle(item.seriesTag);
      if (key) {
        const group = tagGroups.get(key) ?? { name: item.seriesTag, items: [] };
        group.items.push(item);
        tagGroups.set(key, group);
        taggedIds.add(item.id);
      }
    }
  }

  for (const item of items) {
    if (taggedIds.has(item.id)) continue; // already grouped or is a series episode
    const key = collectionKey(item.title);
    if (!key) continue;
    const group = heuristicGroups.get(key) ?? [];
    group.push(item);
    heuristicGroups.set(key, group);
  }

  for (const group of tagGroups.values()) {
    if (group.items.length < 2) continue;
    // The tag itself is the strongest possible name — it's what the file was actually
    // tagged as, not a guess reconstructed from divergent title spellings.
    await assignCollection(group.name, group.items);
  }
  for (const group of heuristicGroups.values()) {
    if (group.length < 2) continue;
    await assignCollection(deriveCollectionName(group.map((i) => i.title)), group);
  }
}

async function assignCollection(name: string, group: { id: string }[]): Promise<void> {
  const collection = await prisma.collection.upsert({
    where: { name },
    update: {},
    create: { name },
  });
  await prisma.mediaItem.updateMany({
    where: { id: { in: group.map((i) => i.id) } },
    data: { collectionId: collection.id },
  });
}

async function walk(dir: string, isPhotoLibrary: boolean): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full, isPhotoLibrary)));
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (isPhotoLibrary ? IMAGE_EXTENSIONS.has(ext) : VIDEO_EXTENSIONS.has(ext)) {
        files.push(full);
      }
    }
  }
  return files;
}

export async function scanLibrary(libraryId: string): Promise<{ added: number; total: number }> {
  const library = await prisma.library.findUniqueOrThrow({ where: { id: libraryId } });
  const isPhotoLibrary = library.type === "PHOTOS";
  const settings = await readSettings({ autoMetadata: true, tmdbApiKey: true, language: true });
  // Photos never get a TMDB lookup — there is nothing to match them against.
  const autoMetadata = (settings?.autoMetadata ?? true) && !isPhotoLibrary;
  const files = await walk(library.path, isPhotoLibrary);
  let added = 0;

  for (const filePath of files) {
    const existing = await prisma.mediaItem.findUnique({ where: { filePath } });
    if (existing) continue;

    if (isPhotoLibrary) {
      // Photos have no streams or runtime: just the frame size and file size.
      const [size, fileStat] = await Promise.all([probeImageSize(filePath), stat(filePath)]);
      await prisma.mediaItem.create({
        data: {
          libraryId: library.id,
          title: titleFromFilename(path.basename(filePath)),
          filePath,
          width: size.width,
          height: size.height,
          sizeBytes: BigInt(fileStat.size),
        },
      });
      added++;
      continue;
    }

    const [probe, fileStat] = await Promise.all([ffprobe(filePath), stat(filePath)]);
    const fileName = path.basename(filePath);
    const rawTitle = probe.title ?? titleFromFilename(fileName);
    const fileParsed = parseMediaName(fileName);
    const tagParsed = probe.title ? parseMediaName(probe.title) : null;
    const parsed =
      fileParsed.episodeNumber != null || fileParsed.showName
        ? fileParsed
        : tagParsed && !looksLikeReleaseName(probe.title)
          ? tagParsed
          : fileParsed;

    let onlineMeta = null;
    if (autoMetadata) {
      try {
        const metaOpts = {
          tmdbApiKey: settings?.tmdbApiKey,
          language: settings?.language,
        };
        const metaHints = { tmdbId: probe.tmdbId, imdbId: probe.imdbId };
        const primaryInput =
          probe.title && !looksLikeReleaseName(probe.title) ? probe.title : fileName;
        onlineMeta =
          (await lookupOnlineMetadata(primaryInput, library.type, metaOpts, metaHints)) ??
          (primaryInput !== fileName
            ? await lookupOnlineMetadata(fileName, library.type, metaOpts, metaHints)
            : null);
      } catch {
        onlineMeta = null;
      }
    }

    // Embedded tags from rippers often copy the release filename into
    // title/description — never store that as prose (see screenshot bug).
    const safeProbeTitle = probe.title && !looksLikeReleaseName(probe.title) ? probe.title : undefined;
    const safeProbeOverview =
      probe.overview && !looksLikeReleaseName(probe.overview) ? probe.overview : undefined;

    await prisma.mediaItem.create({
      data: {
        libraryId: library.id,
        title: onlineMeta?.cleanTitle ?? safeProbeTitle ?? (parsed.cleanTitle || rawTitle),
        filePath,
        durationSec: probe.durationSec,
        container: probe.container,
        videoCodec: probe.videoCodec,
        audioCodec: probe.audioCodec,
        width: probe.width,
        height: probe.height,
        sizeBytes: BigInt(fileStat.size),
        genre: probe.genre ?? onlineMeta?.genre ?? detectGenre(library.path, filePath),
        overview: safeProbeOverview ?? onlineMeta?.overview,
        credits: onlineMeta?.credits ?? null,
        trailerUrl: onlineMeta?.trailerUrl ?? null,
        cleanTitle: onlineMeta?.cleanTitle ?? parsed.cleanTitle ?? undefined,
        originalTitle: onlineMeta?.originalTitle ?? undefined,
        castJson: onlineMeta?.cast?.length ? JSON.stringify(onlineMeta.cast) : undefined,
        galleryJson: onlineMeta?.gallery?.length ? JSON.stringify(onlineMeta.gallery) : undefined,
        logoUrl: onlineMeta?.logoUrl ?? undefined,
        imdbId: onlineMeta?.imdbId ?? probe.imdbId ?? undefined,
        tmdbId: onlineMeta?.tmdbId ?? probe.tmdbId ?? undefined,
        posterUrl: onlineMeta?.posterUrl,
        backdropUrl: onlineMeta?.backdropUrl,
        year: parsed.year ?? onlineMeta?.year,
        rating: onlineMeta?.rating,
        showName: parsed.showName ? (onlineMeta?.cleanTitle ?? parsed.showName) : null,
        seasonNumber: parsed.seasonNumber,
        episodeNumber: parsed.episodeNumber,
        seriesTag: probe.seriesTag ?? (parsed.showName ? (onlineMeta?.cleanTitle ?? parsed.showName) : undefined),
        enrichedAt: onlineMeta ? new Date() : null,
      },
    });
    added++;
  }

  await groupIntoCollections(library.id);

  void dispatchWebhook("library.scan", {
    libraryId: library.id,
    libraryName: library.name,
    added,
    total: files.length,
  });

  return { added, total: files.length };
}

