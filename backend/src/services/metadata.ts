import { limitFfmpeg } from "./limiter.js";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DATA_DIR } from "../config.js";
import { prisma } from "../db.js";
import { ensureSettings } from "./settings.js";

export interface ParsedEpisodeInfo {
  showName: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  cleanTitle: string;
  year: number | null;
}

export interface CastMember {
  id: number | null;
  name: string;
  character: string | null;
  profileUrl: string | null;
}

export interface EnrichedMetadata {
  posterUrl?: string | null;
  backdropUrl?: string | null;
  overview?: string | null;
  genre?: string | null;
  year?: number | null;
  rating?: number | null;
  trailerUrl?: string | null;
  /** Short human credit line, e.g. "Regie: Max Mustermann · mit Anna Beispiel". */
  credits?: string | null;
  /** TMDB display title (localized), without release junk. */
  cleanTitle?: string | null;
  originalTitle?: string | null;
  cast?: CastMember[];
  gallery?: string[];
  /** TMDB title logo (transparent PNG rendered title art, e.g. "TENET"). */
  logoUrl?: string | null;
  imdbId?: string | null;
  tmdbId?: number | null;
}

/**
 * Junk detector for embedded/file-derived text: scene filenames as titles or
 * "descriptions" (a common ripper tag, e.g. DESCRIPTION = the source release
 * name). True when the value looks like a release filename, not prose.
 */
export function looksLikeReleaseName(text: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  const t = text.trim();
  if (/\.[a-z0-9]{2,4}$/i.test(t)) return true; // ends in .mkv/.mp4/…
  if (/[._][a-z0-9._-]{2,}/i.test(t) && /\b(19|20)\d{2}\b/.test(t) && /\b(1080p|720p|2160p|x264|x265|bluray|blu-?ray|web-?dl|opus|german|dl)\b/i.test(t)) return true;
  if (/\b(1080p|720p|2160p|480p|x264|x265|h26[45]|hevc|web-?dl|webrip|bluray|blu-?ray|bdrip|dvdrip|hdtv|remux)\b/i.test(t)) return true;
  if (/^[A-Za-z0-9._-]+$/.test(t) && t.includes(".") && t.length > 25) return true;
  return false;
}

/** Release/encoding junk that shows up in scene filenames and never belongs in a title. */
const RELEASE_NOISE =
  /\b(1080p|720p|2160p|480p|4k|uhd|x264|x265|h26[45]|hevc|av1|10bit|8bit|hdr10?|dolby|dv|web-?dl|webrip|web|bluray|blu-?ray|brrip|bdrip|remux|dvdrip|hdtv|dts|dtshd|ac3|eac3|truehd|atmos|aac|opus|flac|ddp?5[\.\[]1|german|deutsch|english|eng|subbed|sub|dubbed|dual|multi|dl|proper|repack|extended|uncut|unrated|directors?\.?cut|yify|yts|rarbg|fu[nm]|ntb|cmrg|psa|evo|team|hq|stars|sparks|geckos|amiable|rovers|flux|fgt|etrg|qxr|tigole|deflate|demand|strife|cakes|ggez|framestor|epsilon|internal|subsplease|horriblesubs)\b/gi;

/** Known leading scene/anime group prefixes like "stars-cowboy.bebop..." */
const LEADING_SCENE_GROUPS = new Set([
  "stars", "sparks", "geckos", "amiable", "rovers", "ntb", "flux", "yify", "yts",
  "rarbg", "etrg", "fgt", "evo", "cmrg", "psa", "qxr", "tigole", "deflate",
  "demand", "strife", "cakes", "ggez", "framestor", "epsilon", "internal",
  "proper", "repack", "subsplease", "horriblesubs", "judas", "ember", "asw",
  "dkb", "mkv", "hd", "ger", "eng", "dl", "fun", "fum", "syncopy", "dimension",
  "lol", "asap", "killers", "batv", "fleet", "avs", "sva", "tbs", "memento",
]);

/** Trailing "-GROUP" scene suffix, e.g. "....x265.10bit-FuN". */
function stripReleaseGroup(text: string): string {
  // Strip bracketed tags like [SubsPlease], [1080p], [720p x265]
  let s = text.replace(/\[[^\]]{1,40}\]/g, " ").trim();
  // Strip known leading scene group prefix (e.g. "stars-cowboy.bebop.e04")
  const lead = s.match(/^([a-z0-9]{2,14})-(.+)$/i);
  if (lead && LEADING_SCENE_GROUPS.has(lead[1].toLowerCase())) {
    s = lead[2];
  }
  // Strip trailing " - GROUP" or "-GROUP"
  s = s.replace(/\s+-\s+(?:stars|sparks|geckos|amiable|rovers|ntb|flux|yify|yts|rarbg|evo|cmrg|psa|fu[nm])\s*$/i, "");
  // Only the last dash segment is the group; a hyphen inside the real title
  // (e.g. "Spider-Man") appears earlier and is preserved.
  return s.replace(/-[A-Za-z0-9]{2,12}$/, "");
}

function toDisplayCase(text: string): string {
  const letters = text.replace(/[^a-zA-ZÀ-ÿ]/g, "");
  if (!letters) return text;
  const allLower = letters === letters.toLowerCase();
  const allUpper = letters === letters.toUpperCase() && letters.length > 3;
  if (!allLower && !allUpper) return text;
  const minor = new Set(["of", "the", "and", "a", "an", "in", "on", "at", "to", "for", "by", "der", "die", "das", "und", "von", "im", "am"]);
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((w, idx) => (idx > 0 && minor.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

export function parseMediaName(rawTitle: string): ParsedEpisodeInfo {
  let text = stripReleaseGroup(rawTitle.trim().replace(/\.[a-z0-9]{2,4}$/i, ""));
  let year: number | null = null;
  const yearMatch = text.match(/\(?\b((?:19|20)\d{2})\)?/);
  if (yearMatch) {
    const parsedYear = Number(yearMatch[1]);
    if (parsedYear >= 1900 && parsedYear <= new Date().getFullYear() + 2) {
      year = parsedYear;
    }
  }

  // Match S01E02, S1E2, 1x02, "Staffel 1 Folge 2", OR standalone E04 / Ep04 / Episode 04 / Folge 04
  const fullEpMatch =
    text.match(/^(.*?)\s*[.\-_\s]*[sS](\d{1,2})\s*[eE](\d{1,3})\b/) ??
    text.match(/^(.*?)\s*[.\-_\s]*(\d{1,2})x(\d{1,3})\b/i) ??
    text.match(/^(.*?)\s*Staffel\s*(\d{1,2})\s*(?:Folge|Episode)\s*(\d{1,3})\b/i);

  const soloEpMatch = !fullEpMatch
    ? text.match(/^(.*?)\s*[.\-_\s]+(?:[eE][pP]?\.?|Episode\s*|Folge\s*)(\d{1,3})\b/)
    : null;

  let showName: string | null = null;
  let seasonNumber: number | null = null;
  let episodeNumber: number | null = null;

  if (fullEpMatch) {
    showName = fullEpMatch[1]
      .replace(/[._]+/g, " ")
      .replace(/\(?\b(19|20)\d{2}\)?/g, "")
      .replace(RELEASE_NOISE, " ")
      .replace(/\s*[-–—]+\s*$/, "")
      .replace(/\s{2,}/g, " ")
      .trim() || null;
    seasonNumber = Number(fullEpMatch[2]);
    episodeNumber = Number(fullEpMatch[3]);
  } else if (soloEpMatch && soloEpMatch[1].trim().length >= 2) {
    showName = soloEpMatch[1]
      .replace(/[._]+/g, " ")
      .replace(/\(?\b(19|20)\d{2}\)?/g, "")
      .replace(RELEASE_NOISE, " ")
      .replace(/\s*[-–—]+\s*$/, "")
      .replace(/\s{2,}/g, " ")
      .trim() || null;
    seasonNumber = 1;
    episodeNumber = Number(soloEpMatch[2]);
  }

  if (showName) {
    showName = toDisplayCase(showName);
  }

  // The title ends at the year when there is one — everything after it is
  // release metadata ("...2026.German.OPUS.DL..."), not part of the name.
  const yearIdx = year ? text.search(/\(?\b(?:19|20)\d{2}\b\)?/) : -1;
  const titlePart = yearIdx > 0 ? text.slice(0, yearIdx) : text;

  const cleanRaw = (showName ?? titlePart)
    .replace(/\(?\b(19|20)\d{2}\)?/g, "")
    .replace(RELEASE_NOISE, " ")
    .replace(/[._]+/g, " ")
    .replace(/\s*[-–—]+\s*$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  const cleanTitle = cleanRaw ? toDisplayCase(cleanRaw) : rawTitle;

  return {
    showName,
    seasonNumber,
    episodeNumber,
    cleanTitle,
    year,
  };
}

const POSTER_CACHE_DIR = path.join(DATA_DIR, "posters");

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1500);
}

function safeHttpsUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith("https://")) return null;
  return trimmed.slice(0, 500);
}

async function fetchFromTmdb(
  query: string,
  isShow: boolean,
  year: number | null,
  apiKey: string,
  language: string,
  tmdbIdHint?: number | null,
  imdbIdHint?: string | null,
): Promise<EnrichedMetadata | null> {
  const endpoint = isShow ? "tv" : "movie";
  const langMap: Record<string, string> = {
    de: "de-DE",
    en: "en-US",
    fr: "fr-FR",
    es: "es-ES",
    ru: "ru-RU",
    pt: "pt-PT",
    it: "it-IT",
  };
  const lang = langMap[language] ?? "de-DE";
  const params = new URLSearchParams({ api_key: apiKey, query, language: lang });
  if (year && !isShow) params.set("year", String(year));

  // Embedded FUN_TMDB/FUN_IMDB tags (or a stored id) beat fuzzy search:
  // resolve the exact title first, fall back to text search.
  let seededId: number | null = tmdbIdHint ?? null;
  if (!seededId && imdbIdHint) {
    const findRes = await fetch(
      `https://api.themoviedb.org/3/find/${encodeURIComponent(imdbIdHint)}?api_key=${apiKey}&external_source=imdb_id&language=${lang}`,
      { signal: AbortSignal.timeout(6000) },
    ).catch(() => null);
    if (findRes?.ok) {
      const found = (await findRes.json().catch(() => null)) as {
        movie_results?: { id: number }[];
        tv_results?: { id: number }[];
      } | null;
      seededId = (isShow ? found?.tv_results?.[0]?.id : found?.movie_results?.[0]?.id) ?? null;
    }
  }
  if (seededId) return fetchTmdbById(seededId, isShow, apiKey, lang);

  const res = await fetch(`https://api.themoviedb.org/3/search/${endpoint}?${params}`, {
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    results?: {
      id: number;
      title?: string;
      name?: string;
      original_title?: string;
      original_name?: string;
      poster_path?: string;
      backdrop_path?: string;
      overview?: string;
      vote_average?: number;
      release_date?: string;
      first_air_date?: string;
      genre_ids?: number[];
    }[];
  };
  const hit = data.results?.[0];
  if (!hit) return null;

  const dateStr = hit.release_date ?? hit.first_air_date ?? "";
  const parsedYear = dateStr.length >= 4 ? Number(dateStr.slice(0, 4)) : null;

  const cleanTitle = (hit.title ?? hit.name)?.trim() || null;
  const originalTitle = (hit.original_title ?? hit.original_name)?.trim() || null;

  const base: EnrichedMetadata = {
    posterUrl: hit.poster_path ? safeHttpsUrl(`https://image.tmdb.org/t/p/w500${hit.poster_path}`) : null,
    backdropUrl: hit.backdrop_path ? safeHttpsUrl(`https://image.tmdb.org/t/p/w1280${hit.backdrop_path}`) : null,
    overview: hit.overview?.trim() || null,
    year: Number.isFinite(parsedYear) ? parsedYear : year,
    rating: typeof hit.vote_average === "number" && hit.vote_average > 0 ? Math.round(hit.vote_average * 10) / 10 : null,
    genre: mapGenreIds(hit.genre_ids, isShow),
    cleanTitle,
    originalTitle: originalTitle && originalTitle !== cleanTitle ? originalTitle : null,
    tmdbId: hit.id,
  };

  // Cast, crew, a real trailer and stills need extra calls. A dead network must
  // never lose the metadata we already have, so each one fails soft.
  const details = await fetchTmdbDetails(hit.id, isShow, apiKey, lang).catch(() => null);
  if (details) {
    base.credits = details.credits;
    base.trailerUrl = details.trailerUrl;
    base.genre = details.genre ?? base.genre;
    base.overview = base.overview ?? details.overview;
    base.cast = details.cast;
    base.gallery = details.gallery;
    base.logoUrl = details.logoUrl;
    base.imdbId = details.imdbId;
    if (!base.cleanTitle && details.cleanTitle) base.cleanTitle = details.cleanTitle;
    if (!base.originalTitle && details.originalTitle) base.originalTitle = details.originalTitle;
  }
  return base;
}

/** Full detail fetch by TMDB id (used when the file itself carries FUN_TMDB/FUN_IMDB). */
async function fetchTmdbById(
  id: number,
  isShow: boolean,
  apiKey: string,
  language: string,
): Promise<EnrichedMetadata | null> {
  const details = await fetchTmdbDetails(id, isShow, apiKey, language).catch(() => null);
  if (!details) return null;
  return {
    cleanTitle: details.cleanTitle,
    originalTitle: details.originalTitle,
    credits: details.credits,
    trailerUrl: details.trailerUrl,
    cast: details.cast,
    gallery: details.gallery,
    logoUrl: details.logoUrl,
    imdbId: details.imdbId,
    tmdbId: id,
    genre: details.genre,
    overview: details.overview,
    posterUrl: details.posterUrl,
    backdropUrl: details.backdropUrl,
    year: details.year,
    rating: details.rating,
  };
}

/** TMDB genre ids — stable across the API, so we can name them without an extra call. */
const MOVIE_GENRES: Record<number, string> = {
  28: "Action", 12: "Adventure", 16: "Animation", 35: "Comedy", 80: "Crime",
  99: "Documentary", 18: "Drama", 10751: "Family", 14: "Fantasy", 36: "History",
  27: "Horror", 10402: "Music", 9648: "Mystery", 10749: "Romance",
  878: "Science Fiction", 10770: "TV Movie", 53: "Thriller", 10752: "War", 37: "Western",
};
const TV_GENRES: Record<number, string> = {
  10759: "Action & Adventure", 16: "Animation", 35: "Comedy", 80: "Crime",
  99: "Documentary", 18: "Drama", 10751: "Family", 10762: "Kids", 9648: "Mystery",
  10763: "News", 10764: "Reality", 10765: "Sci-Fi & Fantasy", 10766: "Soap",
  10767: "Talk", 10768: "War & Politics", 37: "Western",
};

function mapGenreIds(ids: number[] | undefined, isShow: boolean): string | null {
  if (!ids?.length) return null;
  const table = isShow ? TV_GENRES : MOVIE_GENRES;
  const names = ids.map((id) => table[id]).filter(Boolean).slice(0, 3);
  return names.length ? names.join(", ") : null;
}

interface TmdbDetails {
  credits: string | null;
  trailerUrl: string | null;
  genre: string | null;
  overview: string | null;
  cast: CastMember[];
  gallery: string[];
  logoUrl: string | null;
  imdbId: string | null;
  cleanTitle: string | null;
  originalTitle: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  year: number | null;
  rating: number | null;
}

/** Cast (top billed, with photos), director/creator, trailer, stills and IMDb id. */
async function fetchTmdbDetails(
  id: number,
  isShow: boolean,
  apiKey: string,
  language: string,
): Promise<TmdbDetails | null> {
  const endpoint = isShow ? "tv" : "movie";
  const detailParams = new URLSearchParams({
    api_key: apiKey,
    language,
    append_to_response: "credits,videos,images,external_ids",
    include_image_language: `${language.slice(0, 2)},null`,
  });
  const detailsRes = await fetch(`https://api.themoviedb.org/3/${endpoint}/${id}?${detailParams}`, {
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!detailsRes?.ok) return null;
  const d = (await detailsRes.json().catch(() => null)) as {
    title?: string;
    name?: string;
    original_title?: string;
    original_name?: string;
    overview?: string;
    poster_path?: string;
    backdrop_path?: string;
    vote_average?: number;
    release_date?: string;
    first_air_date?: string;
    genres?: { name?: string }[];
    imdb_id?: string;
    external_ids?: { imdb_id?: string };
    credits?: {
      cast?: { id?: number; name?: string; character?: string; profile_path?: string | null }[];
      crew?: { name?: string; job?: string }[];
    };
    videos?: {
      results?: { site?: string; key?: string; type?: string; official?: boolean; iso_639_1?: string }[];
    };
    images?: {
      backdrops?: { file_path?: string }[];
      logos?: { file_path?: string; iso_639_1?: string; vote_average?: number }[];
    };
  } | null;
  if (!d) return null;

  const castMembers: CastMember[] = (d.credits?.cast ?? [])
    .filter((p) => p.name?.trim())
    .slice(0, 12)
    .map((p) => ({
      id: typeof p.id === "number" ? p.id : null,
      name: p.name!.trim(),
      character: p.character?.trim() || null,
      profileUrl: p.profile_path ? safeHttpsUrl(`https://image.tmdb.org/t/p/w185${p.profile_path}`) : null,
    }));
  const director =
    (d.credits?.crew ?? []).find((p) => p.job === (isShow ? "Creator" : "Director"))?.name?.trim() || null;

  const rank = (x: { type?: string; official?: boolean; iso_639_1?: string }) =>
    (x.type === "Trailer" ? 0 : x.type === "Teaser" ? 2 : 9) +
    (x.official ? 0 : 1) +
    (x.iso_639_1 === language.slice(0, 2) ? 0 : 1);
  const pick = (d.videos?.results ?? [])
    .filter((x) => x.site === "YouTube" && x.key && (x.type === "Trailer" || x.type === "Teaser"))
    .sort((a, b) => rank(a) - rank(b))[0];
  const trailerUrl = pick?.key ? `https://www.youtube.com/watch?v=${pick.key}` : null;

  const gallery = (d.images?.backdrops ?? [])
    .map((b) => (b.file_path ? safeHttpsUrl(`https://image.tmdb.org/t/p/w780${b.file_path}`) : null))
    .filter((u): u is string => Boolean(u))
    .slice(0, 8);

  const logoPool = (d.images?.logos ?? []).filter((l) => l.file_path);
  const pickLogo = (pred: (l: NonNullable<typeof logoPool>[number]) => boolean) =>
    logoPool.filter(pred).sort((a, b) => (b.vote_average ?? 0) - (a.vote_average ?? 0))[0];
  const logo =
    pickLogo((l) => l.iso_639_1 === language.slice(0, 2)) ??
    pickLogo((l) => l.iso_639_1 === "en") ??
    pickLogo(() => true);
  const logoUrl = logo?.file_path ? safeHttpsUrl(`https://image.tmdb.org/t/p/w500${logo.file_path}`) : null;

  const parts: string[] = [];
  if (director) parts.push(`${isShow ? "Von" : "Regie"}: ${director}`);
  if (castMembers.length) parts.push(`Mit ${castMembers.slice(0, 4).map((p) => p.name).join(", ")}`);

  const cleanTitle = (d.title ?? d.name)?.trim() || null;
  const originalTitle = (d.original_title ?? d.original_name)?.trim() || null;
  const dateStr = d.release_date ?? d.first_air_date ?? "";
  const year = dateStr.length >= 4 && Number.isFinite(Number(dateStr.slice(0, 4))) ? Number(dateStr.slice(0, 4)) : null;
  return {
    credits: parts.length ? parts.join(" · ") : null,
    trailerUrl,
    genre: d.genres?.map((g) => g.name?.trim()).filter(Boolean).slice(0, 3).join(", ") || null,
    overview: d.overview?.trim() || null,
    cast: castMembers,
    gallery,
    logoUrl,
    imdbId: d.imdb_id ?? d.external_ids?.imdb_id ?? null,
    cleanTitle,
    originalTitle: originalTitle && originalTitle !== cleanTitle ? originalTitle : null,
    posterUrl: d.poster_path ? safeHttpsUrl(`https://image.tmdb.org/t/p/w500${d.poster_path}`) : null,
    backdropUrl: d.backdrop_path ? safeHttpsUrl(`https://image.tmdb.org/t/p/w1280${d.backdrop_path}`) : null,
    year,
    rating: typeof d.vote_average === "number" && d.vote_average > 0 ? Math.round(d.vote_average * 10) / 10 : null,
  };
}

async function fetchFromTvMaze(
  query: string,
  seasonNumber?: number | null,
  episodeNumber?: number | null,
): Promise<EnrichedMetadata | null> {
  const res = await fetch(
    `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(query)}&embed[]=episodes&embed[]=cast&embed[]=images`,
    { signal: AbortSignal.timeout(6000) },
  ).catch(() => null);
  if (!res?.ok) return null;
  const show = (await res.json().catch(() => null)) as {
    name?: string;
    image?: { original?: string; medium?: string };
    summary?: string;
    genres?: string[];
    premiered?: string;
    rating?: { average?: number };
    externals?: { imdb?: string | null };
    _embedded?: {
      episodes?: {
        season?: number;
        number?: number;
        name?: string;
        summary?: string;
        image?: { original?: string; medium?: string };
      }[];
      cast?: {
        person?: { id?: number; name?: string; image?: { medium?: string; original?: string } };
        character?: { name?: string };
      }[];
      images?: {
        type?: string;
        main?: boolean;
        resolutions?: {
          original?: { url?: string; width?: number; height?: number };
          medium?: { url?: string; width?: number; height?: number };
        };
      }[];
    };
  } | null;
  if (!show?.name) return null;

  const ep =
    episodeNumber != null
      ? (show._embedded?.episodes ?? []).find(
          (e) =>
            e.number === episodeNumber &&
            (seasonNumber == null || e.season === seasonNumber),
        )
      : undefined;

  const showImages = show._embedded?.images ?? [];
  const pickShowImg = (type: string, requireLandscape = false): string | null => {
    const matches = showImages
      .filter((img) => {
        if (img.type !== type) return false;
        const orig = img.resolutions?.original;
        if (!orig?.url) return false;
        if (requireLandscape && orig.width && orig.height && orig.width < orig.height) return false;
        return true;
      })
      .sort((a, b) => {
        if (Boolean(a.main) !== Boolean(b.main)) return a.main ? -1 : 1;
        return (b.resolutions?.original?.width ?? 0) - (a.resolutions?.original?.width ?? 0);
      });
    return safeHttpsUrl(matches[0]?.resolutions?.original?.url ?? matches[0]?.resolutions?.medium?.url);
  };

  // Always use official series cover artwork — never an episode preview frame.
  const poster =
    pickShowImg("poster") ?? safeHttpsUrl(show.image?.original ?? show.image?.medium);
  const officialBackdrop =
    pickShowImg("background", true) ?? pickShowImg("background") ?? pickShowImg("banner", true);
  const rawLogoUrl = pickShowImg("typography");
  // Only accept transparent formats (PNG/WebP) as floating title logos — JPEGs render as opaque boxes.
  const logoUrl = rawLogoUrl && /\.(png|webp)(\?|$)/i.test(rawLogoUrl) ? rawLogoUrl : null;
  const year = show.premiered && show.premiered.length >= 4 ? Number(show.premiered.slice(0, 4)) : null;

  const cast: CastMember[] = (show._embedded?.cast ?? [])
    .filter((c) => c.person?.name?.trim())
    .slice(0, 12)
    .map((c) => ({
      id: typeof c.person?.id === "number" ? c.person.id : null,
      name: c.person!.name!.trim(),
      character: c.character?.name?.trim() || null,
      profileUrl: safeHttpsUrl(c.person?.image?.medium ?? c.person?.image?.original),
    }));

  const credits = cast.length ? `Mit ${cast.slice(0, 4).map((c) => c.name).join(", ")}` : null;
  const epOverview = ep?.summary ? stripHtml(ep.summary) : null;
  const showOverview = show.summary ? stripHtml(show.summary) : null;
  const overview =
    ep?.name && epOverview
      ? `${ep.name} — ${epOverview}`
      : epOverview ?? showOverview;

  const epStill = safeHttpsUrl(ep?.image?.original ?? ep?.image?.medium);
  const artGallery = showImages
    .filter((img) => img.type === "background" || img.type === "poster")
    .map((img) => safeHttpsUrl(img.resolutions?.original?.url ?? img.resolutions?.medium?.url))
    .filter((u): u is string => Boolean(u));
  const gallery = [...new Set([epStill, ...artGallery].filter((u): u is string => Boolean(u)))].slice(0, 8);

  return {
    cleanTitle: show.name.trim(),
    posterUrl: poster,
    backdropUrl: officialBackdrop ?? poster,
    logoUrl,
    overview,
    genre: show.genres?.slice(0, 3).join(", ") || null,
    year: Number.isFinite(year) ? year : null,
    rating: typeof show.rating?.average === "number" ? Math.round(show.rating.average * 10) / 10 : null,
    imdbId: show.externals?.imdb ?? null,
    cast,
    credits,
    gallery,
  };
}

interface ImdbSuggestResult extends EnrichedMetadata {
  detectedIsShow: boolean;
}

/** Zero-key IMDb public suggestion endpoint — resolves official movie & TV titles, posters, years, cast, and IMDb IDs. */
async function fetchFromImdbSuggest(
  query: string,
  preferShow: boolean,
  year: number | null,
): Promise<ImdbSuggestResult | null> {
  const cleaned = query.trim().slice(0, 80);
  if (!cleaned) return null;
  const res = await fetch(
    `https://v3.sg.media-imdb.com/suggestion/x/${encodeURIComponent(cleaned)}.json`,
    {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; movpot/1.0)" },
      signal: AbortSignal.timeout(5000),
    },
  ).catch(() => null);
  if (!res?.ok) return null;
  const data = (await res.json().catch(() => null)) as {
    d?: {
      id?: string;
      l?: string;
      qid?: string;
      s?: string;
      y?: number;
      i?: { imageUrl?: string };
    }[];
  } | null;

  const titles = (data?.d ?? []).filter((item) => item.id?.startsWith("tt") && item.l?.trim());
  if (!titles.length) return null;

  const isShowQid = (qid?: string) => qid === "tvSeries" || qid === "tvMiniSeries" || qid === "tvEpisode";
  const isMovieQid = (qid?: string) => qid === "movie" || qid === "tvMovie" || qid === "short";

  const scored = titles
    .map((item, idx) => {
      let score = 20 - idx * 3;
      if (preferShow && isShowQid(item.qid)) score += 12;
      if (!preferShow && isMovieQid(item.qid)) score += 12;
      if (year && item.y && Math.abs(item.y - year) <= 1) score += 10;
      if (item.i?.imageUrl) score += 4;
      return { item, score };
    })
    .sort((a, b) => b.score - a.score);

  const hit = scored[0]?.item;
  if (!hit?.l) return null;

  const rawImg = hit.i?.imageUrl;
  const posterUrl = safeHttpsUrl(rawImg);
  const credits = hit.s?.trim() ? `Mit ${hit.s.trim()}` : null;

  return {
    cleanTitle: hit.l.trim(),
    imdbId: hit.id ?? null,
    year: typeof hit.y === "number" && Number.isFinite(hit.y) ? hit.y : year,
    posterUrl,
    backdropUrl: posterUrl,
    credits,
    detectedIsShow: isShowQid(hit.qid),
  };
}

/** Zero-key Wikipedia REST summary fallback for localized movie plot overviews. */
async function fetchWikipediaOverview(
  title: string,
  year: number | null,
  isShow: boolean,
  language: string,
): Promise<string | null> {
  const wikiLang = ["de", "en", "fr", "es", "it", "pt", "ru"].includes(language) ? language : "de";
  const hint = isShow ? (wikiLang === "de" ? "Fernsehserie" : "TV series") : (wikiLang === "de" ? "Film" : "film");
  const searchQ = [title, year ? String(year) : "", hint].filter(Boolean).join(" ");
  const searchRes = await fetch(
    `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(searchQ)}&srlimit=1&format=json`,
    { headers: { "User-Agent": "movpot/1.0" }, signal: AbortSignal.timeout(4000) },
  ).catch(() => null);
  if (!searchRes?.ok) return null;
  const searchData = (await searchRes.json().catch(() => null)) as {
    query?: { search?: { title?: string }[] };
  } | null;
  const pageTitle = searchData?.query?.search?.[0]?.title;
  if (!pageTitle) return null;

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, "");
  if (!norm(pageTitle).includes(norm(title).slice(0, Math.min(8, norm(title).length)))) {
    return null;
  }

  const sumRes = await fetch(
    `https://${wikiLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(pageTitle)}`,
    { headers: { "User-Agent": "movpot/1.0" }, signal: AbortSignal.timeout(4000) },
  ).catch(() => null);
  if (!sumRes?.ok) return null;
  const sum = (await sumRes.json().catch(() => null)) as { extract?: string } | null;
  return sum?.extract?.trim().slice(0, 1200) || null;
}

async function fetchFromItunes(query: string, language: string): Promise<EnrichedMetadata | null> {
  const countryMap: Record<string, string> = {
    de: "DE",
    en: "US",
    fr: "FR",
    es: "ES",
    ru: "RU",
    pt: "PT",
    it: "IT",
  };
  const country = countryMap[language] ?? "DE";
  const url = `https://itunes.apple.com/search?media=movie&entity=movie&limit=1&country=${country}&term=${encodeURIComponent(query)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!res?.ok) return null;
  const data = (await res.json().catch(() => null)) as {
    results?: {
      trackName?: string;
      artworkUrl100?: string;
      longDescription?: string;
      shortDescription?: string;
      primaryGenreName?: string;
      releaseDate?: string;
    }[];
  } | null;
  const hit = data?.results?.[0];
  if (!hit) return null;
  const highResArt = hit.artworkUrl100 ? safeHttpsUrl(hit.artworkUrl100.replace(/100x100bb/i, "600x600bb")) : null;
  const year = hit.releaseDate && hit.releaseDate.length >= 4 ? Number(hit.releaseDate.slice(0, 4)) : null;
  return {
    cleanTitle: hit.trackName?.trim() || null,
    posterUrl: highResArt,
    backdropUrl: highResArt,
    overview: (hit.longDescription ?? hit.shortDescription)?.trim().slice(0, 1500) || null,
    genre: hit.primaryGenreName?.trim() || null,
    year: Number.isFinite(year) ? year : null,
  };
}

async function verifyImageUrl(url: string): Promise<string | null> {
  const safe = safeHttpsUrl(url);
  if (!safe) return null;
  const res = await fetch(safe, {
    method: "HEAD",
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
  if (!res?.ok) return null;
  const ct = res.headers.get("content-type") ?? "";
  if (ct && !ct.toLowerCase().startsWith("image/")) return null;
  return safe;
}

/** Verifies that a YouTube trailer actually exists and is not marked unplayable/unembeddable. */
async function verifyYouTubeTrailer(youtubeIdOrUrl: string | null | undefined): Promise<string | null> {
  if (!youtubeIdOrUrl) return null;
  const trimmed = youtubeIdOrUrl.trim();
  const idMatch = trimmed.match(/(?:v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{11})/) ?? (/^[A-Za-z0-9_-]{11}$/.test(trimmed) ? [trimmed, trimmed] : null);
  const id = idMatch?.[1];
  if (!id) return null;
  const watchUrl = `https://www.youtube.com/watch?v=${id}`;

  const [oembedRes, pageRes] = await Promise.all([
    fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`, {
      signal: AbortSignal.timeout(4000),
    }).catch(() => null),
    fetch(watchUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(4000),
    }).catch(() => null),
  ]);

  if (!oembedRes?.ok) return null;
  if (pageRes?.ok) {
    const html = await pageRes.text().catch(() => "");
    if (
      /"status"\s*:\s*"(?:UNPLAYABLE|ERROR)"/.test(html) ||
      /"playableInEmbed"\s*:\s*false/.test(html)
    ) {
      return null;
    }
  }
  return watchUrl;
}

/**
 * Zero-key Cinemeta / Metahub artwork & metadata enrichment by IMDb ID.
 * Supplies official transparent title logos (logoUrl) and official 16:9 cover key art
 * (backdropUrl) for both movies and TV series.
 */
async function fetchFromCinemeta(
  imdbId: string,
  isShow: boolean,
): Promise<EnrichedMetadata | null> {
  const cleanId = imdbId.trim();
  if (!/^tt\d+$/.test(cleanId)) return null;
  const kind = isShow ? "series" : "movie";

  const [metaRes, verifiedLogo, verifiedBg, verifiedPoster] = await Promise.all([
    fetch(`https://v3-cinemeta.strem.io/meta/${kind}/${encodeURIComponent(cleanId)}.json`, {
      signal: AbortSignal.timeout(5000),
    }).catch(() => null),
    verifyImageUrl(`https://images.metahub.space/logo/medium/${cleanId}/img`),
    verifyImageUrl(`https://images.metahub.space/background/medium/${cleanId}/img`),
    verifyImageUrl(`https://images.metahub.space/poster/medium/${cleanId}/img`),
  ]);

  const data = metaRes?.ok
    ? ((await metaRes.json().catch(() => null)) as {
        meta?: {
          name?: string;
          poster?: string;
          background?: string;
          logo?: string;
          description?: string;
          genres?: string[];
          imdbRating?: string;
          releaseInfo?: string;
          cast?: string[];
          director?: string[];
          trailers?: { source?: string; type?: string }[];
        };
      } | null)
    : null;
  const m = data?.meta;

  const logoUrl = verifiedLogo ?? (m?.logo ? await verifyImageUrl(m.logo) : null);
  const backdropUrl = verifiedBg ?? (m?.background ? await verifyImageUrl(m.background) : null);
  const posterUrl = verifiedPoster ?? safeHttpsUrl(m?.poster);

  if (!logoUrl && !backdropUrl && !posterUrl && !m?.name) return null;

  const yearMatch = m?.releaseInfo?.match(/\b(19|20)\d{2}\b/);
  const year = yearMatch ? Number(yearMatch[0]) : null;
  const ratingNum = m?.imdbRating ? Number(m.imdbRating) : NaN;

  let trailerUrl: string | null = null;
  for (const t of (m?.trailers ?? []).slice(0, 3)) {
    if (!t.source) continue;
    const verified = await verifyYouTubeTrailer(t.source);
    if (verified) {
      trailerUrl = verified;
      break;
    }
  }

  const creditsParts: string[] = [];
  if (m?.director?.length) creditsParts.push(`${isShow ? "Von" : "Regie"}: ${m.director.slice(0, 2).join(", ")}`);
  if (m?.cast?.length) creditsParts.push(`Mit ${m.cast.slice(0, 4).join(", ")}`);

  return {
    cleanTitle: m?.name?.trim() || null,
    logoUrl,
    backdropUrl,
    posterUrl,
    overview: m?.description?.trim().slice(0, 1500) || null,
    genre: m?.genres?.slice(0, 3).join(", ") || null,
    year: year && Number.isFinite(year) ? year : null,
    rating: Number.isFinite(ratingNum) && ratingNum > 0 ? Math.round(ratingNum * 10) / 10 : null,
    credits: creditsParts.length ? creditsParts.join(" · ") : null,
    trailerUrl,
    imdbId: cleanId,
  };
}

function mergeMetadata(primary: EnrichedMetadata | null, secondary: EnrichedMetadata | null): EnrichedMetadata | null {
  if (!primary) return secondary;
  if (!secondary) return primary;
  return {
    cleanTitle: primary.cleanTitle ?? secondary.cleanTitle,
    originalTitle: primary.originalTitle ?? secondary.originalTitle,
    posterUrl: primary.posterUrl ?? secondary.posterUrl,
    backdropUrl: primary.backdropUrl ?? secondary.backdropUrl,
    overview: primary.overview ?? secondary.overview,
    genre: primary.genre ?? secondary.genre,
    year: primary.year ?? secondary.year,
    rating: primary.rating ?? secondary.rating,
    trailerUrl: primary.trailerUrl ?? secondary.trailerUrl,
    credits: primary.credits ?? secondary.credits,
    cast: primary.cast?.length ? primary.cast : secondary.cast,
    gallery: primary.gallery?.length ? primary.gallery : secondary.gallery,
    logoUrl: primary.logoUrl ?? secondary.logoUrl,
    imdbId: primary.imdbId ?? secondary.imdbId,
    tmdbId: primary.tmdbId ?? secondary.tmdbId,
  };
}

function buildCandidateQueries(cleanTitle: string): string[] {
  const candidates: string[] = [];
  const push = (q: string) => {
    const trimmed = q.trim();
    if (trimmed.length >= 2 && !candidates.includes(trimmed)) candidates.push(trimmed);
  };
  push(cleanTitle);
  // If an unknown release group prefix remained (e.g. "mygroup-cowboy bebop"), try without it
  const strippedLead = cleanTitle.replace(/^[a-z0-9]{2,14}-\s*/i, "");
  if (strippedLead !== cleanTitle) push(strippedLead);
  // If a subtitle after " - " or ": " exists, also try the base title
  const beforeDash = strippedLead.split(/\s+[-–—:]\s+/)[0];
  if (beforeDash && beforeDash !== strippedLead) push(beforeDash);
  return candidates;
}

/**
 * Fetches online metadata (real title, official cover, title logo, overview, genre, year, rating, cast).
 * Uses optional TMDB API key first; falls back automatically to zero-key TVmaze, IMDb Suggestion,
 * Cinemeta/Metahub (official 16:9 covers + transparent title logos), iTunes Search, and Wikipedia.
 */
export interface MetadataHints {
  tmdbId?: number | null;
  imdbId?: string | null;
}

async function enhanceWithCinemetaCover(
  meta: EnrichedMetadata,
  isShow: boolean,
): Promise<EnrichedMetadata> {
  if (!meta.imdbId) return meta;
  const needLogo = !meta.logoUrl;
  const needLandscapeCover = !meta.backdropUrl || meta.backdropUrl === meta.posterUrl;
  const needTrailer = !meta.trailerUrl;
  if (!needLogo && !needLandscapeCover && !needTrailer && meta.genre && meta.rating) return meta;

  const cm = await fetchFromCinemeta(meta.imdbId, isShow).catch(() => null);
  if (!cm) return meta;

  return {
    ...meta,
    logoUrl: meta.logoUrl ?? cm.logoUrl,
    // Prefer official 16:9 cover key art when current backdrop is missing or just a vertical poster copy.
    backdropUrl: cm.backdropUrl ?? meta.backdropUrl,
    posterUrl: meta.posterUrl ?? cm.posterUrl,
    genre: meta.genre ?? cm.genre,
    rating: meta.rating ?? cm.rating,
    trailerUrl: meta.trailerUrl ?? cm.trailerUrl,
    credits: meta.credits ?? cm.credits,
    overview: meta.overview ?? cm.overview,
  };
}

export async function lookupOnlineMetadata(
  title: string,
  libraryType: string,
  settings: { tmdbApiKey?: string | null; language?: string | null },
  hints?: MetadataHints,
): Promise<EnrichedMetadata | null> {
  const parsed = parseMediaName(title);
  const isShow = libraryType === "SHOWS" || parsed.seasonNumber !== null || parsed.episodeNumber !== null;
  const queries = buildCandidateQueries(parsed.cleanTitle);
  const lang = settings.language ?? "de";

  try {
    if (settings.tmdbApiKey?.trim()) {
      const apiKey = settings.tmdbApiKey.trim();
      for (const q of queries) {
        const tmdb = await fetchFromTmdb(q, isShow, parsed.year, apiKey, lang, hints?.tmdbId, hints?.imdbId);
        if (tmdb) return enhanceWithCinemetaCover(tmdb, isShow);
        // If library is MOVIES but file is actually a show (or vice versa), try the other TMDB endpoint
        const alt = await fetchFromTmdb(q, !isShow, parsed.year, apiKey, lang);
        if (alt) return enhanceWithCinemetaCover(alt, !isShow);
      }
    }

    for (const q of queries) {
      if (isShow) {
        const [tvm, imdb] = await Promise.all([
          fetchFromTvMaze(q, parsed.seasonNumber, parsed.episodeNumber),
          fetchFromImdbSuggest(q, true, parsed.year),
        ]);
        const merged = mergeMetadata(tvm, imdb);
        if (merged) return enhanceWithCinemetaCover(merged, true);
      } else {
        const [imdb, itunes] = await Promise.all([
          fetchFromImdbSuggest(q, false, parsed.year),
          fetchFromItunes(q, lang),
        ]);
        let merged = mergeMetadata(itunes, imdb);
        let detectedShow = Boolean(imdb?.detectedIsShow);
        // If IMDb recognized this file as a TV series (even inside a Movies folder), pull rich show data from TVmaze!
        if (detectedShow) {
          const tvm = await fetchFromTvMaze(imdb?.cleanTitle ?? q, parsed.seasonNumber, parsed.episodeNumber);
          merged = mergeMetadata(tvm, merged);
        } else if (!merged) {
          const tvm = await fetchFromTvMaze(q, parsed.seasonNumber, parsed.episodeNumber);
          if (tvm) {
            merged = tvm;
            detectedShow = true;
          }
        }
        if (merged) {
          merged = await enhanceWithCinemetaCover(merged, detectedShow);
          if (!merged.overview && merged.cleanTitle) {
            merged.overview = await fetchWikipediaOverview(
              merged.cleanTitle,
              merged.year ?? parsed.year,
              detectedShow,
              lang,
            );
          }
          return merged;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function enrichMediaItem(itemId: string): Promise<boolean> {
  const item = await prisma.mediaItem.findUnique({
    where: { id: itemId },
    include: { library: true },
  });
  if (!item) return false;

  const settings = await ensureSettings();

  const fileParsed = parseMediaName(path.basename(item.filePath));
  const titleParsed = parseMediaName(item.title);
  const parsed =
    fileParsed.episodeNumber != null || fileParsed.showName
      ? fileParsed
      : looksLikeReleaseName(item.title)
        ? fileParsed
        : titleParsed;

  const isEpisodeItem =
    item.episodeNumber != null ||
    item.seasonNumber != null ||
    fileParsed.episodeNumber != null ||
    fileParsed.seasonNumber != null;
  const effectiveLibraryType = isEpisodeItem ? "SHOWS" : item.library.type;
  const lookupInput =
    isEpisodeItem && fileParsed.showName
      ? path.basename(item.filePath)
      : looksLikeReleaseName(item.title)
        ? path.basename(item.filePath)
        : item.title;
  const online =
    (await lookupOnlineMetadata(lookupInput, effectiveLibraryType, settings, {
      tmdbId: item.tmdbId,
      imdbId: item.imdbId,
    })) ??
    (lookupInput !== path.basename(item.filePath)
      ? await lookupOnlineMetadata(path.basename(item.filePath), effectiveLibraryType, settings, {
          tmdbId: item.tmdbId,
          imdbId: item.imdbId,
        })
      : null);

  const garbageOverview = looksLikeReleaseName(item.overview) ? null : item.overview;
  const resolvedTitle =
    online?.cleanTitle ?? (looksLikeReleaseName(item.title) ? parsed.cleanTitle : item.title);

  await prisma.mediaItem.update({
    where: { id: item.id },
    data: {
      enrichedAt: new Date(),
      title: resolvedTitle,
      posterUrl: online?.posterUrl ?? item.posterUrl,
      backdropUrl: online?.backdropUrl ?? item.backdropUrl,
      overview: online?.overview ?? garbageOverview,
      credits: online?.credits ?? item.credits,
      trailerUrl: online ? (online.trailerUrl ?? null) : item.trailerUrl,
      cleanTitle: online?.cleanTitle ?? parsed.cleanTitle ?? item.cleanTitle,
      originalTitle: online?.originalTitle ?? item.originalTitle,
      castJson: online?.cast?.length ? JSON.stringify(online.cast) : item.castJson,
      galleryJson: online?.gallery?.length ? JSON.stringify(online.gallery) : item.galleryJson,
      logoUrl: online?.logoUrl ?? item.logoUrl,
      imdbId: online?.imdbId ?? item.imdbId,
      tmdbId: online?.tmdbId ?? item.tmdbId,
      genre: item.genre ?? online?.genre ?? null,
      year: online?.year ?? parsed.year ?? item.year,
      rating: online?.rating ?? item.rating,
      showName: item.showName ?? (parsed.showName ? online?.cleanTitle ?? parsed.showName : null),
      seasonNumber: item.seasonNumber ?? parsed.seasonNumber,
      episodeNumber: item.episodeNumber ?? parsed.episodeNumber,
    },
  });

  return Boolean(online);
}

/**
 * Extracts and caches a local JPEG frame thumbnail from the video file via ffmpeg,
 * so even offline home videos / self-hosted rips always have real artwork.
 */
async function ensureLocalPosterFrameInner(
  itemId: string,
  filePath: string,
  durationSec: number | null,
): Promise<string | null> {
  await mkdir(POSTER_CACHE_DIR, { recursive: true });
  const safeId = itemId.replace(/[^a-zA-Z0-9_-]/g, "");
  const outPath = path.join(POSTER_CACHE_DIR, `${safeId}.jpg`);
  if (existsSync(outPath)) return outPath;

  const seekSec = durationSec && durationSec > 12 ? Math.min(Math.floor(durationSec * 0.15), 180) : 2;

  return new Promise((resolve) => {
    const proc = spawn("ffmpeg", [
      "-y",
      "-ss",
      String(seekSec),
      "-i",
      filePath,
      "-frames:v",
      "1",
      "-q:v",
      "4",
      "-vf",
      "scale=480:-2",
      outPath,
    ]);
    const timer = setTimeout(() => {
      if (!proc.killed) proc.kill("SIGKILL");
      resolve(null);
    }, 8000);
    proc.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      resolve(code === 0 && existsSync(outPath) ? outPath : null);
    });
  });
}

export function ensureLocalPosterFrame(itemId: string, filePath: string, durationSec: number | null): Promise<string | null> {
  return limitFfmpeg(() => ensureLocalPosterFrameInner(itemId, filePath, durationSec));
}
