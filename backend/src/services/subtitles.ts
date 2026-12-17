import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Response } from "express";

export interface AudioTrackInfo {
  index: number;
  language: string;
  title: string;
  codec: string;
  channels: number | null;
}

export interface SubtitleTrackInfo {
  id: string;
  kind: "sidecar" | "embedded";
  language: string;
  label: string;
  fileName?: string;
  streamIndex?: number;
}

export interface MediaTracksResult {
  audio: AudioTrackInfo[];
  subtitles: SubtitleTrackInfo[];
}

export function srtToVtt(srt: string): string {
  const normalized = srt.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  // Convert SRT timestamp commas (00:01:23,456) to WebVTT dots (00:01:23.456)
  const body = normalized.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
  return `WEBVTT\n\n${body}`;
}

const LANG_NAMES: Record<string, string> = {
  ger: "Deutsch", deu: "Deutsch", de: "Deutsch", eng: "Englisch", en: "Englisch", fre: "Französisch", fra: "Französisch",
  fr: "Französisch", spa: "Spanisch", es: "Spanisch", ita: "Italienisch", it: "Italienisch", jpn: "Japanisch", ja: "Japanisch",
  tur: "Türkisch", tr: "Türkisch", rus: "Russisch", ru: "Russisch", por: "Portugiesisch", pt: "Portugiesisch",
};

function audioLabel(lang: string, title: string, _codec?: string, _channels?: number): string {
  const name = LANG_NAMES[lang] ?? (lang === "und" ? "" : lang.toUpperCase());
  const t = title.trim();
  // Commentary / audio-description tracks keep their own tag; everything else is just the language.
  const special = /kommentar|commentary|audiodeskription|audio description|beschreibung/i.test(t) ? t : "";
  return special ? `${name ? `${name} · ` : ""}${special}` : name;
}

/** Makes track names unique: "Deutsch" twice becomes "Deutsch" / "Deutsch (2)", unnamed tracks "Tonspur N". */
function finalizeAudioLabels(tracks: AudioTrackInfo[]): void {
  const seen = new Map<string, number>();
  for (const t of tracks) {
    const base = t.title || "Tonspur";
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    t.title = n > 1 || (!t.title && tracks.length > 1) ? `${base} ${n}` : base;
  }
  const counts = new Map<string, number>();
  for (const t of tracks) counts.set(t.title.replace(/ \d+$/, ""), (counts.get(t.title.replace(/ \d+$/, "")) ?? 0) + 1);
  for (const t of tracks) {
    const base = t.title.replace(/ \d+$/, "");
    if ((counts.get(base) ?? 0) === 1) t.title = base;
  }
}

function probeStreams(filePath: string): Promise<{ audio: AudioTrackInfo[]; embeddedSubs: SubtitleTrackInfo[] }> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_streams",
      filePath,
    ]);
    let out = "";
    proc.stdout.on("data", (c) => (out += c));
    proc.on("error", () => resolve({ audio: [], embeddedSubs: [] }));
    proc.on("close", () => {
      try {
        const parsed = JSON.parse(out) as {
          streams?: {
            codec_type?: string;
            codec_name?: string;
            channels?: number;
            tags?: Record<string, string>;
          }[];
        };
        const audio: AudioTrackInfo[] = [];
        const embeddedSubs: SubtitleTrackInfo[] = [];
        let audioIdx = 0;
        let subIdx = 0;
        const textSubCodecs = new Set(["subrip", "srt", "ass", "ssa", "webvtt", "mov_text", "text"]);

        for (const s of parsed.streams ?? []) {
          const lang = (s.tags?.language ?? s.tags?.LANGUAGE ?? "und").toLowerCase();
          const title = s.tags?.title ?? s.tags?.TITLE ?? "";
          if (s.codec_type === "audio") {
            audio.push({
              index: audioIdx,
              language: lang,
              title: audioLabel(lang, title, s.codec_name, s.channels),
              codec: s.codec_name ?? "unknown",
              channels: s.channels ?? null,
            });
            audioIdx++;
          } else if (s.codec_type === "subtitle") {
            if (textSubCodecs.has((s.codec_name ?? "").toLowerCase())) {
              embeddedSubs.push({
                id: `emb-${subIdx}`,
                kind: "embedded",
                language: lang,
                label: title || `${lang.toUpperCase()} (Embedded)`,
                streamIndex: subIdx,
              });
            }
            subIdx++;
          }
        }
        finalizeAudioLabels(audio);
        resolve({ audio, embeddedSubs });
      } catch {
        resolve({ audio: [], embeddedSubs: [] });
      }
    });
  });
}

async function discoverSidecarSubtitles(filePath: string): Promise<SubtitleTrackInfo[]> {
  const dir = path.dirname(filePath);
  const baseName = path.basename(filePath, path.extname(filePath)).toLowerCase();
  try {
    const files = await readdir(dir);
    const tracks: SubtitleTrackInfo[] = [];
    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      if (ext !== ".srt" && ext !== ".vtt") continue;
      const lower = file.toLowerCase();
      if (!lower.startsWith(baseName)) continue;
      // Extract optional language tag e.g. Movie.de.srt -> "de"
      const suffix = file.slice(baseName.length, -ext.length).replace(/^[._-]+/, "");
      const lang = suffix ? suffix.slice(0, 12).toLowerCase() : "und";
      tracks.push({
        id: `file-${encodeURIComponent(file)}`,
        kind: "sidecar",
        language: lang,
        label: suffix ? `${suffix.toUpperCase()} (${ext.slice(1).toUpperCase()})` : `Untertitel (${ext.slice(1).toUpperCase()})`,
        fileName: file,
      });
    }
    return tracks;
  } catch {
    return [];
  }
}

export async function listMediaTracks(filePath: string): Promise<MediaTracksResult> {
  const [{ audio, embeddedSubs }, sidecars] = await Promise.all([
    probeStreams(filePath),
    discoverSidecarSubtitles(filePath),
  ]);
  return { audio, subtitles: [...sidecars, ...embeddedSubs] };
}

export async function streamSubtitleVtt(filePath: string, trackId: string, res: Response): Promise<void> {
  if (trackId.startsWith("file-")) {
    let fileName: string;
    try {
      fileName = decodeURIComponent(trackId.slice(5));
    } catch {
      res.status(400).json({ error: "Invalid subtitle track" });
      return;
    }
    // Strict confinement: filename must not contain path separators
    if (!fileName || fileName.includes("/") || fileName.includes("\\") || fileName.includes("..")) {
      res.status(400).json({ error: "Invalid subtitle track" });
      return;
    }
    const ext = path.extname(fileName).toLowerCase();
    if (ext !== ".srt" && ext !== ".vtt") {
      res.status(400).json({ error: "Unsupported subtitle format" });
      return;
    }
    const subPath = path.join(path.dirname(filePath), fileName);
    try {
      const raw = await readFile(subPath, "utf8");
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.send(ext === ".srt" ? srtToVtt(raw) : raw);
    } catch {
      res.status(404).json({ error: "Subtitle file not found" });
    }
    return;
  }

  if (trackId.startsWith("emb-")) {
    const idx = Number(trackId.slice(4));
    if (!Number.isInteger(idx) || idx < 0 || idx > 64) {
      res.status(400).json({ error: "Invalid embedded subtitle index" });
      return;
    }
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    const proc = spawn("ffmpeg", ["-v", "error", "-i", filePath, "-map", `0:s:${idx}`, "-f", "webvtt", "pipe:1"]);
    proc.stdout.pipe(res);
    res.on("close", () => {
      if (!proc.killed) proc.kill("SIGKILL");
    });
    return;
  }

  res.status(404).json({ error: "Subtitle track not found" });
}
