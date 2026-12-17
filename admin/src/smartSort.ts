/** Decides from file name / folder whether an upload is a movie or an episode and where it belongs. */
export interface SortTarget {
  kind: "MOVIES" | "SHOWS";
  /** Sub-folder inside the library, e.g. "Breaking Bad/Staffel 01" (empty for movies). */
  subdir: string;
  label: string;
}

const EPISODE_RES = [/^(.*?)[ ._-]*s(\d{1,2})[ ._-]*e(\d{1,3})/i, /^(.*?)[ ._-]*(\d{1,2})x(\d{2,3})\b/i];

function cleanTitle(raw: string): string {
  const t = raw
    .replace(/[._]+/g, " ")
    .replace(/\s+-\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return t.replace(/\b([a-zäöü])(\w*)/g, (_m, a: string, b: string) => a.toUpperCase() + b);
}

export function classifyUpload(file: File): SortTarget {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
  const folders = rel ? rel.split("/").slice(0, -1) : [];
  const base = file.name.replace(/\.[^.]+$/, "");

  for (const re of EPISODE_RES) {
    const m = base.match(re);
    if (!m) continue;
    let show = cleanTitle(m[1]);
    if (!show) {
      const folder = folders.find((f) => !/^(s(taffel|eason)?[ ._-]*\d+)$/i.test(f));
      show = folder ? cleanTitle(folder) : "Unbekannte Serie";
    }
    const season = String(Number(m[2])).padStart(2, "0");
    return { kind: "SHOWS", subdir: `${show}/Staffel ${season}`, label: `${show} · S${season}E${m[3]}` };
  }
  const seasonFolder = folders.find((f) => /^(staffel|season)[ ._-]*\d+$/i.test(f));
  if (seasonFolder && folders.length > 1) {
    const show = cleanTitle(folders[folders.indexOf(seasonFolder) - 1] ?? folders[0]);
    const n = String(Number(seasonFolder.match(/\d+/)?.[0] ?? 1)).padStart(2, "0");
    return { kind: "SHOWS", subdir: `${show}/Staffel ${n}`, label: `${show} · Staffel ${n}` };
  }
  return { kind: "MOVIES", subdir: "", label: cleanTitle(base) };
}
