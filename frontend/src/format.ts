export function formatDuration(sec: number | null): string {
  if (!sec || sec <= 0) return "–";
  if (sec < 60) return `${Math.max(1, Math.round(sec))} Sek.`;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h > 0) return m > 0 ? `${h} Std. ${m} Min.` : `${h} Std.`;
  return `${m} Min.`;
}

export function formatCompactDuration(sec: number | null): string {
  if (!sec || sec <= 0) return "";
  if (sec < 60) return `${Math.max(1, Math.round(sec))}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m} Min`;
}

export function formatPlaybackTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

/** "Nachrichten 360 (1080p) [Geo-blocked]" → "Nachrichten 360" (quality/geo tags of IPTV lists). */
export function cleanChannelName(name: string): string {
  const out = name
    .replace(/\s*[([](?:\d{3,4}p|hd|sd|fhd|uhd|4k|geo-?blocked|not 24\/7|backup|alt(?:ernative)?)[)\]]/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return out || name;
}

/** Browsers can't decode AC-3/E-AC-3/DTS/TrueHD: such audio plays silent unless the server transcodes it. */
export function audioNeedsTranscode(codec?: string | null): boolean {
  if (!codec) return false;
  return !/^(aac|mp3|mp2|opus|vorbis|flac|pcm_)/i.test(codec);
}
