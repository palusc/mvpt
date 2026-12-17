import { prisma } from "../db.js";
import { getSeason, isSeasonActive, seasonScore } from "./seasonal.js";

const DAY_SEC = 86400;
const DEFAULT_DURATION_SEC = 90 * 60; // used only for items whose real duration ffprobe couldn't read
const DAYPARTS = [
  { name: "night" as const, startSec: 0, endSec: 6 * 3600 },
  { name: "morning" as const, startSec: 6 * 3600, endSec: 12 * 3600 },
  { name: "day" as const, startSec: 12 * 3600, endSec: 18 * 3600 },
  { name: "evening" as const, startSec: 18 * 3600, endSec: DAY_SEC },
];
type Daypart = (typeof DAYPARTS)[number]["name"];

const NIGHT_GENRES = new Set(["horror", "thriller", "mystery", "crime"]);
const MORNING_GENRES = new Set(["family", "animation", "adventure"]);
const EVENING_GENRES = new Set(["action", "sci-fi", "drama", "fantasy"]);

/** Buckets by genre using only what we actually detected — no invented metadata. */
function genreDaypart(genre: string | null): Daypart {
  const g = genre?.toLowerCase() ?? "";
  if (NIGHT_GENRES.has(g)) return "night";
  if (MORNING_GENRES.has(g)) return "morning";
  if (EVENING_GENRES.has(g)) return "evening";
  return "day";
}

// Deterministic PRNG (mulberry32) so a given channel+day always produces the
// same schedule for every viewer, without persisting a cursor anywhere.
function mulberry32(seed: number) {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const rand = mulberry32(seed);
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export interface SchedulableItem {
  id: string;
  title: string;
  durationSec: number | null;
  genre: string | null;
  overview?: string | null;
  seriesTag?: string | null;
  collectionId?: string | null;
  /** How much more often this item should surface in the rotation than a normal item
   * (1 = normal). Currently only used to softly boost seasonal matches on the Prime
   * channel while a season is active — it's additive, never exclusive. */
  weight?: number;
}

/** A slot in the schedule is filled by a "unit": either a standalone movie (always
 * resolves to itself) or a group of episodes belonging to the same show/collection,
 * which resolves to a different episode each time it's scheduled on a new day — so
 * "Folge 1 heute" really is followed by "Folge 2" the next time that slot comes up,
 * without persisting any playback cursor anywhere. */
interface ScheduleUnit {
  id: string;
  genre: string | null;
  episodeCount: number;
  weight: number;
  /** occurrenceIndex counts this unit's appearances *within the current day* (0 for the
   * first, 1 for the second, …) so that a sparsely-populated daypart forced to repeat the
   * same show several times in one day still advances episode-by-episode instead of
   * looping the identical episode; day-to-day it still advances by one on the (typical)
   * first occurrence of the day, since dayIndex is the dominant term. */
  resolve: (dayIndex: number, occurrenceIndex: number) => SchedulableItem;
}

function parseEpisodeOrder(title: string): [number, number] | null {
  let m = title.match(/s(\d{1,2})[\s._-]*e(\d{1,3})/i);
  if (m) return [Number(m[1]), Number(m[2])];
  m = title.match(/\b(\d{1,2})x(\d{1,3})\b/);
  if (m) return [Number(m[1]), Number(m[2])];
  m = title.match(/\b(?:episode|folge)\s*(\d{1,3})\b/i);
  if (m) return [1, Number(m[1])];
  return null;
}

function sortEpisodes(items: SchedulableItem[]): SchedulableItem[] {
  return [...items].sort((a, b) => {
    const ea = parseEpisodeOrder(a.title);
    const eb = parseEpisodeOrder(b.title);
    if (ea && eb) return ea[0] - eb[0] || ea[1] - eb[1];
    if (ea) return -1;
    if (eb) return 1;
    return a.title.localeCompare(b.title);
  });
}

/** Groups episodes of the same show/collection into one rotating unit; everything else
 * (movies with no series/collection membership) becomes its own standalone unit. */
function buildUnits(items: SchedulableItem[]): ScheduleUnit[] {
  const eligible = items.filter((i) => i.durationSec === null || i.durationSec > 0);
  const groups = new Map<string, SchedulableItem[]>();
  const standalone: SchedulableItem[] = [];

  for (const item of eligible) {
    const key = item.seriesTag || item.collectionId;
    if (key) {
      const group = groups.get(key) ?? [];
      group.push(item);
      groups.set(key, group);
    } else {
      standalone.push(item);
    }
  }

  const units: ScheduleUnit[] = standalone.map((item) => ({
    id: item.id,
    genre: item.genre,
    episodeCount: 1,
    weight: item.weight ?? 1,
    resolve: () => item,
  }));

  for (const [key, group] of groups) {
    if (group.length < 2) {
      const item = group[0];
      units.push({ id: item.id, genre: item.genre, episodeCount: 1, weight: item.weight ?? 1, resolve: () => item });
      continue;
    }
    const episodes = sortEpisodes(group);
    units.push({
      id: key,
      genre: episodes[0].genre,
      episodeCount: episodes.length,
      weight: Math.max(...episodes.map((e) => e.weight ?? 1)),
      resolve: (dayIndex, occurrenceIndex) => {
        const n = episodes.length;
        return episodes[(((dayIndex + occurrenceIndex) % n) + n) % n];
      },
    });
  }

  return units;
}

export interface ScheduleSlot {
  item: SchedulableItem;
  startSec: number; // seconds since the start of that broadcast day
  endSec: number;
}

/**
 * Builds one full day's back-to-back schedule for a channel: units are bucketed into
 * four dayparts by genre (a horror-heavy channel simply fills every daypart from the
 * same pool — nothing breaks, it just doesn't get the daypart texture a mixed channel
 * does), each daypart is filled from a seeded shuffle of its bucket that's re-rotated
 * every day (so reruns cycle through the whole pool over time instead of repeating the
 * same order), cycling the bucket if it runs out before the daypart's hours are
 * covered. A unit belonging to a show resolves to that day's episode via `dayIndex`,
 * so the same recurring slot advances through the show in order.
 */
export function buildDayPlan(items: SchedulableItem[], channelSeed: number, dayIndex: number): ScheduleSlot[] {
  const units = buildUnits(items);
  if (units.length === 0) return [];

  const buckets: Record<Daypart, ScheduleUnit[]> = { night: [], morning: [], day: [], evening: [] };
  for (const unit of units) {
    const bucket = buckets[genreDaypart(unit.genre)];
    // A weighted (seasonally boosted) unit is entered into its bucket more than once, so
    // the seeded shuffle naturally surfaces it more often without ever excluding anything.
    for (let w = 0; w < Math.max(1, Math.round(unit.weight)); w++) bucket.push(unit);
  }
  // Never leave a daypart empty: fall back to the full pool.
  for (const key of Object.keys(buckets) as Daypart[]) {
    if (buckets[key].length === 0) buckets[key] = units;
  }

  const occurrenceCounts = new Map<string, number>();
  const slots: ScheduleSlot[] = [];
  for (const part of DAYPARTS) {
    const seed = channelSeed ^ hashString(part.name) ^ (dayIndex * 2654435761);
    const rotation = seededShuffle(buckets[part.name], seed);
    let cursor = part.startSec;
    let i = 0;
    while (cursor < part.endSec) {
      const unit = rotation[i % rotation.length];
      const occurrenceIndex = occurrenceCounts.get(unit.id) ?? 0;
      occurrenceCounts.set(unit.id, occurrenceIndex + 1);
      const item = unit.resolve(dayIndex, occurrenceIndex);
      const duration = item.durationSec && item.durationSec > 0 ? item.durationSec : DEFAULT_DURATION_SEC;
      slots.push({ item, startSec: cursor, endSec: cursor + duration });
      cursor += duration;
      i++;
    }
  }
  return slots;
}

export interface ChannelDef {
  id: string;
  kind: string;
  genres: string | null;
  seasonId: string | null;
}

export function parseTerms(csv: string | null): string[] {
  return (csv ?? "").split(",").map((g) => g.trim()).filter(Boolean);
}

/** A term matches an item either as an exact genre, or as a free-text keyword found in the
 * title/overview — the same field on a channel (or a Playlist's `terms`) can hold either
 * kind of term, so e.g. "Horror,Thriller" (genres) and "buffy,one tree hill" (keywords)
 * both work as filters. */
export function matchesAnyTerm<T extends { genre: string | null; title: string; overview?: string | null }>(
  item: T,
  terms: string[],
): boolean {
  const genre = item.genre?.toLowerCase();
  const haystack = `${item.title} ${item.overview ?? ""}`.toLowerCase();
  return terms.some((term) => {
    const t = term.toLowerCase();
    return genre === t || haystack.includes(t);
  });
}

export async function eligibleItemsForChannel(channel: ChannelDef): Promise<SchedulableItem[]> {
  const select = {
    id: true,
    title: true,
    durationSec: true,
    genre: true,
    overview: true,
    seriesTag: true,
    collectionId: true,
  } as const;

  if (channel.kind === "MOVIES") {
    const items = await prisma.mediaItem.findMany({ where: { library: { type: "MOVIES" } }, select });
    const terms = parseTerms(channel.genres);
    return terms.length > 0 ? items.filter((i) => matchesAnyTerm(i, terms)) : items;
  }
  if (channel.kind === "SERIES") {
    const items = await prisma.mediaItem.findMany({ where: { library: { type: "SHOWS" } }, select });
    const terms = parseTerms(channel.genres);
    return terms.length > 0 ? items.filter((i) => matchesAnyTerm(i, terms)) : items;
  }
  if (channel.kind === "GENRE") {
    const terms = parseTerms(channel.genres);
    if (terms.length === 0) return [];
    const all = await prisma.mediaItem.findMany({ select });
    return all.filter((i) => matchesAnyTerm(i, terms));
  }
  if (channel.kind === "SEASONAL") {
    if (!channel.seasonId) return [];
    const season = getSeason(channel.seasonId);
    if (!season) return [];
    const all = await prisma.mediaItem.findMany({ select });
    return all.filter((i) => seasonScore(season, `${i.genre ?? ""} ${i.title} ${i.overview ?? ""}`) > 0);
  }

  // MIXED: everything, with an optional soft seasonal boost — during the linked season
  // (if any), matching items surface more often in the rotation, but nothing is excluded
  // and the channel keeps playing everything else the rest of the year.
  const all: SchedulableItem[] = await prisma.mediaItem.findMany({ select });
  if (channel.seasonId && isSeasonActive(channel.seasonId)) {
    const season = getSeason(channel.seasonId)!;
    for (const item of all) {
      const score = seasonScore(season, `${item.genre ?? ""} ${item.title} ${item.overview ?? ""}`);
      if (score > 0) item.weight = Math.min(4, 1 + score);
    }
  }
  return all;
}

export function isChannelOnAir(channel: ChannelDef): boolean {
  if (channel.kind === "SEASONAL") return !!channel.seasonId && isSeasonActive(channel.seasonId);
  return true;
}

interface NowPlaying {
  slot: ScheduleSlot;
  positionSec: number;
  endsAt: Date;
  next: { item: SchedulableItem; startsAt: Date } | null;
}

/** The heart of "pseudo-live": resolves purely from wall-clock time, so tuning in always
 * lands wherever the broadcast would "really" be right now, and two viewers who tune in
 * at the same moment see the exact same position. */
export function resolveNowPlaying(items: SchedulableItem[], channelId: string, now: Date = new Date()): NowPlaying | null {
  if (items.length === 0) return null;
  const channelSeed = hashString(channelId);

  const dayIndex = Math.floor(now.getTime() / (DAY_SEC * 1000));
  const secondsToday = Math.floor((now.getTime() / 1000) % DAY_SEC);
  const startOfDayMs = dayIndex * DAY_SEC * 1000;

  const todayPlan = buildDayPlan(items, channelSeed, dayIndex);
  if (todayPlan.length === 0) return null;

  const currentIndex = todayPlan.findIndex((s) => secondsToday >= s.startSec && secondsToday < s.endSec);
  const current = currentIndex === -1 ? todayPlan[todayPlan.length - 1] : todayPlan[currentIndex];

  let next: NowPlaying["next"] = null;
  if (currentIndex !== -1 && currentIndex + 1 < todayPlan.length) {
    const nextSlot = todayPlan[currentIndex + 1];
    next = { item: nextSlot.item, startsAt: new Date(startOfDayMs + nextSlot.startSec * 1000) };
  } else {
    const tomorrowPlan = buildDayPlan(items, channelSeed, dayIndex + 1);
    if (tomorrowPlan.length > 0) {
      next = { item: tomorrowPlan[0].item, startsAt: new Date(startOfDayMs + DAY_SEC * 1000) };
    }
  }

  return {
    slot: current,
    positionSec: Math.max(0, secondsToday - current.startSec),
    endsAt: new Date(startOfDayMs + current.endSec * 1000),
    next,
  };
}

/** Builds an EPG strip for a channel spanning from now through the given horizon. */
export function buildGuide(items: SchedulableItem[], channelId: string, hoursAhead: number, now: Date = new Date()) {
  const channelSeed = hashString(channelId);
  const dayIndex = Math.floor(now.getTime() / (DAY_SEC * 1000));
  const startOfDayMs = dayIndex * DAY_SEC * 1000;
  const horizonMs = now.getTime() + hoursAhead * 3600 * 1000;

  const entries: { item: SchedulableItem; startsAt: Date; endsAt: Date }[] = [];
  for (let d = 0; entries.length === 0 || startOfDayMs + d * DAY_SEC * 1000 < horizonMs; d++) {
    const plan = buildDayPlan(items, channelSeed, dayIndex + d);
    for (const slot of plan) {
      const startsAt = new Date(startOfDayMs + d * DAY_SEC * 1000 + slot.startSec * 1000);
      const endsAt = new Date(startOfDayMs + d * DAY_SEC * 1000 + slot.endSec * 1000);
      if (endsAt.getTime() < now.getTime() || startsAt.getTime() > horizonMs) continue;
      entries.push({ item: slot.item, startsAt, endsAt });
    }
    if (d > 2) break; // hoursAhead is never used for more than ~48h in practice; hard stop as a safety net
  }
  return entries;
}
