export interface Season {
  id: string;
  label: string;
  /** [month, day] inclusive range, both 1-indexed; supports year wraparound (e.g. Dec-Feb). */
  start: [number, number];
  end: [number, number];
  keywords: string[];
}

const SEASONS: Season[] = [
  {
    id: "spring",
    label: "Frühling",
    start: [3, 1],
    end: [5, 31],
    keywords: ["frühling", "spring", "natur", "nature", "reise", "travel", "roadtrip", "abenteuer", "adventure"],
  },
  {
    id: "summer",
    label: "Sommer",
    start: [6, 1],
    end: [8, 31],
    keywords: ["sommer", "summer", "strand", "beach", "urlaub", "vacation", "meer", "ocean", "insel", "island"],
  },
  {
    id: "autumn",
    label: "Herbst",
    start: [9, 1],
    end: [11, 30],
    keywords: ["herbst", "autumn", "fall", "mystery", "thriller", "krimi", "horror", "halloween", "grusel"],
  },
  {
    id: "winter",
    label: "Winter & Feiertage",
    start: [12, 1],
    end: [2, 29],
    keywords: ["winter", "schnee", "snow", "eis", "ice", "feiertag", "holiday", "weihnacht", "christmas", "silvester"],
  },
];

function inWindow(date: Date, [sm, sd]: [number, number], [em, ed]: [number, number]): boolean {
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const value = m * 100 + d;
  const start = sm * 100 + sd;
  const end = em * 100 + ed;
  return start <= end ? value >= start && value <= end : value >= start || value <= end;
}

export function activeSeasons(date: Date = new Date()): Season[] {
  return SEASONS.filter((s) => inWindow(date, s.start, s.end));
}

export function getSeason(id: string): Season | undefined {
  return SEASONS.find((s) => s.id === id);
}

export function isSeasonActive(id: string, date: Date = new Date()): boolean {
  const season = getSeason(id);
  return !!season && inWindow(date, season.start, season.end);
}

export function allSeasons(): Season[] {
  return SEASONS;
}

export function seasonScore(season: Season, text: string): number {
  const haystack = text.toLowerCase();
  return season.keywords.reduce((score, kw) => (haystack.includes(kw) ? score + 1 : score), 0);
}
