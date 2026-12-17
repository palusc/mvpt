import { ChildProcess, spawn, spawnSync } from "node:child_process";
import { constants as fsConstants, existsSync } from "node:fs";
import { access, rename, stat, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MEDIA_ROOT } from "../config.js";
import { prisma } from "../db.js";
import { detectVmafSupport, findCrfForVmaf } from "./vmaf.js";

export type OptimizerPresetId = "h264_hq" | "hevc_hq" | "av1_hq" | "remux_mp4" | "vmaf_target";
export type MaxResolution = "original" | "1080p" | "720p";

export interface PresetInfo {
  id: OptimizerPresetId;
  name: string;
  codecLabel: string;
  description: string;
  available: boolean;
  recommended: boolean;
  typicalSavings: string;
}

export interface OptimizerCapabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  /** libvmaf present: enables the measured-quality mode. */
  vmafAvailable: boolean;
  inDocker: boolean;
  cpuCount: number;
  threads: number;
  mediaRoot: string | null;
  presets: PresetInfo[];
}

export interface AnalyzedMediaItem {
  id: string;
  title: string;
  libraryId: string;
  libraryName: string;
  fileName: string;
  container: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  sizeBytes: number;
  bitrateMbps: number | null;
  estimatedSavingsBytes: number;
  estimatedSavingsPct: number;
  status: "recommended" | "optimal" | "missing" | "readonly";
  reason: string;
}

export interface LibraryAnalysis {
  totalItems: number;
  totalSizeBytes: number;
  estimatedSavingsBytes: number;
  recommendedCount: number;
  optimalCount: number;
  readonlyCount: number;
  items: AnalyzedMediaItem[];
}

export interface OptimizerJob {
  id: string;
  mediaItemId: string;
  title: string;
  preset: OptimizerPresetId;
  /** VMAF target 0–100 for "vmaf_target" jobs; null otherwise. */
  targetVmaf: number | null;
  /** Codec the measured mode settles on. */
  profileCodec: "av1" | "hevc" | null;
  maxResolution: MaxResolution;
  keepOriginal: boolean;
  minSavingsPercent: number;
  status: "queued" | "running" | "done" | "skipped" | "failed" | "cancelled";
  progressPct: number;
  speed: string | null;
  etaSec: number | null;
  originalBytes: number;
  newBytes: number | null;
  savedBytes: number;
  message: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface OptimizerState {
  running: boolean;
  activeJob: OptimizerJob | null;
  queue: OptimizerJob[];
  history: OptimizerJob[];
  totalSavedBytes: number;
}

interface ProbeSummary {
  durationSec?: number;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  container?: string;
}

let cachedCaps: OptimizerCapabilities | null = null;
let activeProc: ChildProcess | null = null;
let activeTmpPath: string | null = null;
let cancelRequested = false;
let processing = false;

const state: OptimizerState = {
  running: false,
  activeJob: null,
  queue: [],
  history: [],
  totalSavedBytes: 0,
};

function resolveThreads(): number {
  const configured = Number(process.env.OPTIMIZER_THREADS ?? 0);
  const cpus = Math.max(1, os.cpus().length);
  if (Number.isInteger(configured) && configured > 0) {
    return Math.min(cpus, configured);
  }
  return Math.max(1, Math.floor(cpus / 2));
}

export function detectOptimizerCapabilities(): OptimizerCapabilities {
  if (cachedCaps) return cachedCaps;

  const ffprobeRes = spawnSync("ffprobe", ["-version"], { encoding: "utf8", timeout: 3000 });
  const ffprobeAvailable = ffprobeRes.status === 0;

  const encRes = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8", timeout: 4000 });
  const ffmpegAvailable = encRes.status === 0;
  const out = encRes.stdout ?? "";

  const filtersRes = spawnSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8", timeout: 3000 });
  const vmafAvailable = ffmpegAvailable && detectVmafSupport(out, filtersRes.stdout ?? "");

  const hasX264 = ffmpegAvailable && out.includes("libx264");
  const hasX265 = ffmpegAvailable && out.includes("libx265");
  const hasSvtAv1 = ffmpegAvailable && out.includes("libsvtav1");

  const presets: PresetInfo[] = [
    {
      id: "h264_hq",
      name: "H.264 Kompatibel (MP4)",
      codecLabel: "H.264 · CRF 20 · AAC 192k",
      description:
        "Visuell verlustfreie Komprimierung für 100% direktes Abspielen auf jedem Browser, Handy & Smart-TV ohne Live-Transcoding.",
      available: hasX264,
      recommended: false,
      typicalSavings: "30–50 % kleiner",
    },
    {
      id: "hevc_hq",
      name: "H.265 / HEVC Platzsparer (MP4)",
      codecLabel: "HEVC · CRF 22 · hvc1",
      description:
        "Maximale Effizienz bei gleicher Bildschärfe — ideal für große 1080p/4K-Archive. Auf älteren Browsern ggf. Live-Transcoding.",
      available: hasX265,
      recommended: false,
      typicalSavings: "45–65 % kleiner",
    },
    {
      id: "av1_hq",
      name: "AV1 Ultra-Kompakt (MP4)",
      codecLabel: "SVT-AV1 · CRF 28",
      description:
        "Modernster Codec mit kleinster Dateigröße bei sehr hoher Bildqualität. Längere Rechenzeit.",
      available: hasSvtAv1,
      recommended: false,
      typicalSavings: "55–70 % kleiner",
    },
    {
      id: "vmaf_target",
      name: "Gemessene Qualität (VMAF)",
      codecLabel: `VMAF ${vmafAvailable ? "· AV1/HEVC · Ziel 95" : "· nicht verfügbar"}`,
      description:
        "Pro Film wird die tatsächliche Bildqualität gemessen (VMAF) und der kleinste Encode gewählt, der deine Zielqualität noch hält — deutlich mehr Ersparnis als eine feste CRF-Rate, ohne sichtbaren Qualitätsverlust.",
      available: vmafAvailable,
      recommended: vmafAvailable,
      typicalSavings: "55–80 % kleiner",
    },
    {
      id: "remux_mp4",
      name: "Nur Umpacken (Remux → MP4)",
      codecLabel: "Video-Kopie · 0% Verlust",
      description:
        "Wandelt MKV/AVI/MOV in Sekunden ohne Video-Neucodierung in streamfähiges MP4 (Faststart) um.",
      available: ffmpegAvailable,
      recommended: false,
      typicalSavings: "0–5 % · sofort fertig",
    },
  ];

  cachedCaps = {
    ffmpegAvailable,
    ffprobeAvailable,
    vmafAvailable,
    inDocker: existsSync("/.dockerenv"),
    cpuCount: Math.max(1, os.cpus().length),
    threads: resolveThreads(),
    mediaRoot: MEDIA_ROOT,
    presets,
  };
  return cachedCaps;
}

function isConfinedMediaPath(filePath: string): boolean {
  const resolved = path.resolve(filePath);
  if (!MEDIA_ROOT) return true;
  return resolved === MEDIA_ROOT || resolved.startsWith(MEDIA_ROOT + path.sep);
}

async function isDirWritable(filePath: string): Promise<boolean> {
  try {
    await access(path.dirname(filePath), fsConstants.W_OK);
    await access(filePath, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function probeVideo(filePath: string): Promise<ProbeSummary | null> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      filePath,
    ]);
    let out = "";
    proc.stdout.on("data", (chunk) => (out += chunk));
    proc.on("error", () => resolve(null));
    proc.on("close", (code) => {
      if (code !== 0) return resolve(null);
      try {
        const data = JSON.parse(out);
        const v = data.streams?.find((s: { codec_type?: string }) => s.codec_type === "video");
        const a = data.streams?.find((s: { codec_type?: string }) => s.codec_type === "audio");
        if (!v) return resolve(null);
        resolve({
          durationSec: data.format?.duration ? parseFloat(data.format.duration) : undefined,
          container: data.format?.format_name,
          videoCodec: v.codec_name,
          audioCodec: a?.codec_name,
          width: typeof v.width === "number" ? v.width : undefined,
          height: typeof v.height === "number" ? v.height : undefined,
        });
      } catch {
        resolve(null);
      }
    });
  });
}

function estimateSavings(
  item: {
    sizeBytes: number;
    durationSec: number | null;
    videoCodec: string | null;
    height: number | null;
    fileName: string;
  },
  preset: OptimizerPresetId,
): { pct: number; bytes: number; optimal: boolean; reason: string } {
  const codec = (item.videoCodec ?? "").toLowerCase();
  const ext = path.extname(item.fileName).toLowerCase();
  const dur = item.durationSec && item.durationSec > 0 ? item.durationSec : null;
  const bitrateMbps = dur ? (item.sizeBytes * 8) / (dur * 1_000_000) : null;
  const height = item.height ?? 1080;

  if (preset === "vmaf_target") {
    // Measured mode usually lands between AV1 and HEVC fixed-rate savings, and
    // it adapts per film: grain-heavy/soft sources compress less, clean digital
    // masters a lot more. Use the AV1 factor as a conservative estimate.
    const alreadyEfficient = codec === "av1" || codec === "hevc" || codec === "h265";
    if (bitrateMbps === null) {
      return { pct: alreadyEfficient ? 25 : 45, bytes: 0, optimal: false, reason: "Qualität wird vor dem Encode gemessen" };
    }
    const vmafTargetMbps = (height >= 2000 ? 9 : height >= 1000 ? 3.4 : height >= 700 ? 1.7 : 0.9);
    if (bitrateMbps <= vmafTargetMbps * 1.05 && alreadyEfficient) {
      return { pct: 0, bytes: 0, optimal: true, reason: `Bereits effizient (${bitrateMbps.toFixed(1)} Mbit/s)` };
    }
    const pct = Math.round(Math.min(78, Math.max(12, (1 - vmafTargetMbps / bitrateMbps) * 100)));
    return {
      pct,
      bytes: Math.round((item.sizeBytes * pct) / 100),
      optimal: false,
      reason: `Hohe Bitrate (${bitrateMbps.toFixed(1)} Mbit/s) · Qualität wird gemessen`,
    };
  }

  if (preset === "remux_mp4") {
    if (ext === ".mp4" && (codec === "h264" || codec === "hevc" || codec === "av1")) {
      return { pct: 0, bytes: 0, optimal: true, reason: "Bereits im MP4-Container" };
    }
    return { pct: 2, bytes: Math.round(item.sizeBytes * 0.02), optimal: false, reason: `Container ${ext || "?"} → MP4 Faststart` };
  }

  // Target perceptual-lossless bitrates by resolution & target codec
  const baseTargetMbps = height >= 2000 ? 11 : height >= 1000 ? 4.2 : height >= 700 ? 2.1 : 1.1;
  const codecFactor = preset === "av1_hq" ? 0.55 : preset === "hevc_hq" ? 0.65 : 0.95;
  const targetMbps = baseTargetMbps * codecFactor;

  const isAlreadyTargetCodec =
    (preset === "hevc_hq" && (codec === "hevc" || codec === "h265")) ||
    (preset === "av1_hq" && codec === "av1") ||
    (preset === "h264_hq" && codec === "h264" && ext === ".mp4");

  if (bitrateMbps !== null) {
    if (bitrateMbps <= targetMbps * 1.15 && (isAlreadyTargetCodec || codec === "hevc" || codec === "av1")) {
      return {
        pct: 0,
        bytes: 0,
        optimal: true,
        reason: `Bereits sparsam (${bitrateMbps.toFixed(1)} Mbit/s, ${(codec || "video").toUpperCase()})`,
      };
    }
    if (bitrateMbps > targetMbps * 1.2) {
      const rawPct = Math.round(Math.min(72, Math.max(15, (1 - targetMbps / bitrateMbps) * 100)));
      return {
        pct: rawPct,
        bytes: Math.round((item.sizeBytes * rawPct) / 100),
        optimal: false,
        reason: `Hohe Bitrate (${bitrateMbps.toFixed(1)} Mbit/s · ${(codec || "?").toUpperCase()})`,
      };
    }
  }

  if (codec && codec !== "hevc" && codec !== "h265" && codec !== "av1" && preset !== "h264_hq") {
    const pct = preset === "av1_hq" ? 50 : 40;
    return {
      pct,
      bytes: Math.round((item.sizeBytes * pct) / 100),
      optimal: false,
      reason: `Effizienterer Codec möglich (${codec.toUpperCase()} → ${preset === "av1_hq" ? "AV1" : "HEVC"})`,
    };
  }

  if (ext !== ".mp4") {
    return {
      pct: 20,
      bytes: Math.round(item.sizeBytes * 0.2),
      optimal: false,
      reason: `${ext.replace(".", "").toUpperCase()} kann als kompaktes MP4 gespeichert werden`,
    };
  }

  return { pct: 0, bytes: 0, optimal: true, reason: "Bereits gut komprimiert" };
}

export async function analyzeLibraryOptimization(
  preset: OptimizerPresetId = "h264_hq",
  libraryId?: string,
): Promise<LibraryAnalysis> {
  const rows = await prisma.mediaItem.findMany({
    where: libraryId ? { libraryId } : undefined,
    include: { library: { select: { name: true } } },
    orderBy: { sizeBytes: "desc" },
  });

  const items: AnalyzedMediaItem[] = [];
  let totalSizeBytes = 0;
  let estimatedSavingsBytes = 0;
  let recommendedCount = 0;
  let optimalCount = 0;
  let readonlyCount = 0;

  for (const row of rows) {
    const fileName = path.basename(row.filePath);
    let sizeBytes = Number(row.sizeBytes ?? 0n);
    let status: AnalyzedMediaItem["status"] = "optimal";
    let reason = "Bereits optimal";
    let estBytes = 0;
    let estPct = 0;

    if (!isConfinedMediaPath(row.filePath) || !existsSync(row.filePath)) {
      status = "missing";
      reason = "Datei nicht gefunden";
    } else {
      try {
        const st = await stat(row.filePath);
        sizeBytes = st.size;
      } catch {
        // keep DB size
      }
      const writable = await isDirWritable(row.filePath);
      if (!writable) {
        status = "readonly";
        reason = "Ordner ist schreibgeschützt (in Docker :ro entfernen)";
        readonlyCount++;
      } else {
        const est = estimateSavings(
          {
            sizeBytes,
            durationSec: row.durationSec,
            videoCodec: row.videoCodec,
            height: row.height,
            fileName,
          },
          preset,
        );
        estBytes = est.bytes;
        estPct = est.pct;
        reason = est.reason;
        if (est.optimal) {
          status = "optimal";
          optimalCount++;
        } else {
          status = "recommended";
          recommendedCount++;
          estimatedSavingsBytes += estBytes;
        }
      }
    }

    totalSizeBytes += sizeBytes;
    const bitrateMbps =
      row.durationSec && row.durationSec > 0 && sizeBytes > 0
        ? Number(((sizeBytes * 8) / (row.durationSec * 1_000_000)).toFixed(2))
        : null;

    items.push({
      id: row.id,
      title: row.title,
      libraryId: row.libraryId,
      libraryName: row.library.name,
      fileName,
      container: row.container,
      videoCodec: row.videoCodec,
      audioCodec: row.audioCodec,
      width: row.width,
      height: row.height,
      durationSec: row.durationSec,
      sizeBytes,
      bitrateMbps,
      estimatedSavingsBytes: estBytes,
      estimatedSavingsPct: estPct,
      status,
      reason,
    });
  }

  // Sort recommended items with biggest potential savings to the top
  items.sort((a, b) => {
    const rank = (s: AnalyzedMediaItem["status"]) =>
      s === "recommended" ? 0 : s === "readonly" ? 1 : s === "optimal" ? 2 : 3;
    const r = rank(a.status) - rank(b.status);
    if (r !== 0) return r;
    return b.estimatedSavingsBytes - a.estimatedSavingsBytes || b.sizeBytes - a.sizeBytes;
  });

  return {
    totalItems: items.length,
    totalSizeBytes,
    estimatedSavingsBytes,
    recommendedCount,
    optimalCount,
    readonlyCount,
    items,
  };
}

export function getOptimizerState(): OptimizerState {
  return {
    running: state.running,
    activeJob: state.activeJob ? { ...state.activeJob } : null,
    queue: state.queue.map((j) => ({ ...j })),
    history: state.history.map((j) => ({ ...j })),
    totalSavedBytes: state.totalSavedBytes,
  };
}

export async function enqueueOptimizationJobs(opts: {
  mediaItemIds: string[];
  preset: OptimizerPresetId;
  maxResolution?: MaxResolution;
  keepOriginal?: boolean;
  minSavingsPercent?: number;
  targetVmaf?: number;
}): Promise<{ queued: number; skippedDuplicates: number }> {
  const caps = detectOptimizerCapabilities();
  const presetInfo = caps.presets.find((p) => p.id === opts.preset);
  if (!presetInfo || !presetInfo.available) {
    throw new Error(`Encoder-Preset "${opts.preset}" ist auf diesem System nicht verfügbar.`);
  }

  const maxResolution: MaxResolution = opts.maxResolution ?? "original";
  const keepOriginal = Boolean(opts.keepOriginal);
  const isVmaf = opts.preset === "vmaf_target";
  // 95 is the usual "visually indistinguishable" mark; 90 allows bigger savings.
  const targetVmaf = isVmaf ? Math.min(100, Math.max(70, Math.round(opts.targetVmaf ?? 95))) : null;
  // AV1 compresses best, but its VMAF curve is very flat on dark/soft sources,
  // so the search can jump straight to the smallest file. x265's curve has real
  // slope, making the quality measurement far more dependable. Default to HEVC;
  // OPTIMIZER_VMAF_CODEC=av1 opts into the extra 20-30% for a less reliable score.
  const wantAv1 = (process.env.OPTIMIZER_VMAF_CODEC ?? "hevc").toLowerCase() === "av1";
  const capsNow = detectOptimizerCapabilities();
  const vmafCodec = isVmaf
    ? wantAv1 && capsNow.presets.some((p) => p.id === "av1_hq" && p.available)
      ? "av1"
      : "hevc"
    : null;
  const minSavingsPercent = Math.min(80, Math.max(0, Math.round(opts.minSavingsPercent ?? 8)));

  const uniqueIds = Array.from(new Set(opts.mediaItemIds)).slice(0, 500);
  if (uniqueIds.length === 0) {
    return { queued: 0, skippedDuplicates: 0 };
  }

  const items = await prisma.mediaItem.findMany({
    where: { id: { in: uniqueIds } },
  });
  const byId = new Map(items.map((i) => [i.id, i]));

  const existingIds = new Set<string>();
  if (state.activeJob) existingIds.add(state.activeJob.mediaItemId);
  for (const j of state.queue) existingIds.add(j.mediaItemId);

  let queued = 0;
  let skippedDuplicates = 0;

  for (const id of uniqueIds) {
    const item = byId.get(id);
    if (!item) continue;
    if (existingIds.has(id)) {
      skippedDuplicates++;
      continue;
    }
    existingIds.add(id);

    state.queue.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      mediaItemId: item.id,
      title: item.title,
      preset: opts.preset,
      targetVmaf,
      profileCodec: vmafCodec,
      maxResolution,
      keepOriginal,
      minSavingsPercent,
      status: "queued",
      progressPct: 0,
      speed: null,
      etaSec: null,
      originalBytes: Number(item.sizeBytes ?? 0n),
      newBytes: null,
      savedBytes: 0,
      message: null,
      startedAt: null,
      finishedAt: null,
    });
    queued++;
  }

  if (queued > 0 && !processing) {
    void processQueue();
  }

  return { queued, skippedDuplicates };
}

export function cancelOptimizerQueue(cancelCurrent = true): void {
  // Mark queued jobs cancelled
  for (const j of state.queue) {
    j.status = "cancelled";
    j.finishedAt = new Date().toISOString();
    j.message = "Abgebrochen";
    pushHistory(j);
  }
  state.queue = [];

  if (cancelCurrent && activeProc && !activeProc.killed) {
    cancelRequested = true;
    activeProc.kill("SIGTERM");
  }
}

export function stopOptimizerOnShutdown(): void {
  cancelOptimizerQueue(true);
  if (activeTmpPath && existsSync(activeTmpPath)) {
    unlink(activeTmpPath).catch(() => {});
  }
}

function pushHistory(job: OptimizerJob): void {
  state.history.unshift({ ...job });
  if (state.history.length > 40) {
    state.history.length = 40;
  }
}

function buildFfmpegArgs(
  inputPath: string,
  outputPath: string,
  preset: OptimizerPresetId,
  maxResolution: MaxResolution,
  sourceHeight: number | null,
  sourceAudioCodec: string | null,
  threads: number,
  crf?: number | null,
  profileCodec?: "av1" | "hevc" | null,
): string[] {
  const args: string[] = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-map_metadata",
    "0",
    "-threads",
    String(threads),
  ];

  const needScale =
    preset !== "remux_mp4" &&
    maxResolution !== "original" &&
    (sourceHeight == null || sourceHeight > (maxResolution === "1080p" ? 1080 : 720));

  if (needScale) {
    const targetH = maxResolution === "1080p" ? 1080 : 720;
    args.push("-vf", `scale=-2:'min(${targetH},ih)'`);
  }

  if (preset === "vmaf_target") {
    // CRF was measured on a sample; encode the full film with that exact value.
    const useCrf = crf ?? 28;
    if (profileCodec === "hevc") {
      args.push(
        "-c:v", "libx265", "-crf", String(useCrf), "-preset", "medium",
        "-pix_fmt", "yuv420p", "-tag:v", "hvc1", "-x265-params", "log-level=error",
        "-c:a", "aac", "-b:a", "192k",
      );
    } else {
      args.push(
        "-c:v", "libsvtav1", "-crf", String(useCrf), "-preset", "6",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "160k",
      );
    }
  } else if (preset === "remux_mp4") {
    args.push("-c:v", "copy");
    if ((sourceAudioCodec ?? "").toLowerCase() === "aac") {
      args.push("-c:a", "copy");
    } else {
      args.push("-c:a", "aac", "-b:a", "192k");
    }
  } else if (preset === "hevc_hq") {
    args.push(
      "-c:v",
      "libx265",
      "-crf",
      "22",
      "-preset",
      "medium",
      "-pix_fmt",
      "yuv420p",
      "-tag:v",
      "hvc1",
      "-x265-params",
      "log-level=error",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
    );
  } else if (preset === "av1_hq") {
    args.push(
      "-c:v",
      "libsvtav1",
      "-crf",
      "28",
      "-preset",
      "6",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
    );
  } else {
    // h264_hq: perceptually lossless, universally playable
    args.push(
      "-c:v",
      "libx264",
      "-crf",
      "20",
      "-preset",
      "slow",
      "-pix_fmt",
      "yuv420p",
      "-profile:v",
      "high",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
    );
  }

  args.push("-movflags", "+faststart", "-progress", "pipe:1", "-nostats", outputPath);
  return args;
}

async function runSingleJob(job: OptimizerJob): Promise<void> {
  job.status = "running";
  job.startedAt = new Date().toISOString();
  job.progressPct = 0;
  cancelRequested = false;

  const item = await prisma.mediaItem.findUnique({ where: { id: job.mediaItemId } });
  if (!item) {
    job.status = "failed";
    job.message = "Titel existiert nicht mehr in der Datenbank.";
    return;
  }

  if (!isConfinedMediaPath(item.filePath) || !existsSync(item.filePath)) {
    job.status = "failed";
    job.message = "Quelldatei auf der Festplatte nicht gefunden.";
    return;
  }

  if (!(await isDirWritable(item.filePath))) {
    job.status = "failed";
    job.message = "Medien-Ordner ist schreibgeschützt (in Docker :ro entfernen).";
    return;
  }

  const origStat = await stat(item.filePath);
  job.originalBytes = origStat.size;
  const durationSec = item.durationSec && item.durationSec > 0 ? item.durationSec : null;

  const dir = path.dirname(item.filePath);
  const baseName = path.basename(item.filePath, path.extname(item.filePath));
  const tmpPath = path.join(dir, `.movpot-opt-${item.id}.tmp.mp4`);
  const targetPath = path.join(dir, `${baseName}.mp4`);

  // Avoid overwriting a DIFFERENT existing media file with the same .mp4 stem
  if (targetPath !== item.filePath && existsSync(targetPath)) {
    job.status = "failed";
    job.message = `Zieldatei ${path.basename(targetPath)} existiert bereits.`;
    return;
  }

  activeTmpPath = tmpPath;
  const threads = resolveThreads();

  // Measured-quality mode: find the smallest encode that still meets the VMAF
  // target, then encode the whole film with that CRF. Anything else uses its
  // fixed preset CRF.
  let measuredCrf: number | null = null;
  if (job.preset === "vmaf_target") {
    const maxHeight = job.maxResolution === "original" ? null : job.maxResolution === "1080p" ? 1080 : 720;
    job.message = "Messe Bildqualität …";
    try {
      const search = await findCrfForVmaf(
        item.filePath,
        {
          target: job.targetVmaf ?? 95,
          codec: job.profileCodec ?? "av1",
          maxHeight,
          durationSec,
          threads,
        },
        (msg, pct) => {
          job.message = msg;
          job.progressPct = Math.min(35, Math.round(pct * 0.35));
        },
      );
      measuredCrf = search.crf;
      // Never silently ship a file below the requested quality: a dark or
      // already-crushed source can't reach e.g. VMAF 95 no matter the CRF.
      if (!search.reachedTarget) {
        job.status = "skipped";
        job.message =
          `Quelle erreicht nur VMAF ${search.score.toFixed(1)} (Ziel ${job.targetVmaf}) — ` +
          "Original behalten. Tipp: Ziel senken oder anderes Profil wählen.";
        job.progressPct = 100;
        activeTmpPath = null;
        return;
      }
      job.message = `Qualität VMAF ${search.score.toFixed(1)} bei CRF ${search.crf} — encodiere kompletten Film …`;
    } catch (err) {
      job.status = "failed";
      job.message = err instanceof Error ? err.message : "Qualitätsmessung fehlgeschlagen";
      activeTmpPath = null;
      return;
    }
  }

  const args = buildFfmpegArgs(
    item.filePath,
    tmpPath,
    job.preset,
    job.maxResolution,
    item.height,
    item.audioCodec,
    threads,
    measuredCrf,
    job.profileCodec,
  );

  const exitCode = await new Promise<number | null>((resolve) => {
    const proc = spawn("ffmpeg", args);
    activeProc = proc;

    let errTail = "";
    let stdoutBuf = "";

    proc.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split("\n");
      stdoutBuf = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (line.startsWith("out_time_us=") && durationSec) {
          const us = Number(line.slice("out_time_us=".length));
          if (Number.isFinite(us) && us >= 0) {
            const doneSec = us / 1_000_000;
            job.progressPct = Math.min(99, Math.max(0, Math.round((doneSec / durationSec) * 100)));
            if (job.speed) {
              const spd = parseFloat(job.speed.replace("x", ""));
              if (Number.isFinite(spd) && spd > 0.05) {
                job.etaSec = Math.max(1, Math.round((durationSec - doneSec) / spd));
              }
            }
          }
        } else if (line.startsWith("speed=")) {
          const val = line.slice("speed=".length).trim();
          if (val && val !== "N/A") job.speed = val;
        }
      }
    });

    proc.stderr.on("data", (chunk: Buffer) => {
      errTail = (errTail + chunk.toString("utf8")).slice(-800);
    });

    proc.on("error", () => resolve(-1));
    proc.on("close", (code) => {
      activeProc = null;
      if (code !== 0 && errTail.trim()) {
        job.message = errTail.trim().split("\n").pop() ?? "FFmpeg-Fehler";
      }
      resolve(code);
    });
  });

  if (cancelRequested) {
    await unlink(tmpPath).catch(() => {});
    activeTmpPath = null;
    job.status = "cancelled";
    job.message = "Vom Admin abgebrochen — Original unverändert.";
    return;
  }

  if (exitCode !== 0 || !existsSync(tmpPath)) {
    await unlink(tmpPath).catch(() => {});
    activeTmpPath = null;
    job.status = "failed";
    job.message = job.message || "Komprimierung fehlgeschlagen — Original unverändert.";
    return;
  }

  // Verify encoded output integrity with ffprobe before touching the original!
  const newProbe = await probeVideo(tmpPath);
  const newStat = await stat(tmpPath);

  if (!newProbe) {
    await unlink(tmpPath).catch(() => {});
    activeTmpPath = null;
    job.status = "failed";
    job.message = "Ausgabedatei konnte nicht verifiziert werden — Original behalten.";
    return;
  }

  if (durationSec && newProbe.durationSec) {
    const diff = Math.abs(newProbe.durationSec - durationSec);
    if (diff > Math.max(5, durationSec * 0.05)) {
      await unlink(tmpPath).catch(() => {});
      activeTmpPath = null;
      job.status = "failed";
      job.message = "Laufzeit weicht vom Original ab — Sicherheitsabbruch, Original behalten.";
      return;
    }
  }

  const savedBytes = job.originalBytes - newStat.size;
  const savedPct = job.originalBytes > 0 ? (savedBytes / job.originalBytes) * 100 : 0;

  if (job.preset !== "remux_mp4" && savedPct < job.minSavingsPercent) {
    await unlink(tmpPath).catch(() => {});
    activeTmpPath = null;
    job.newBytes = newStat.size;
    job.savedBytes = 0;
    job.progressPct = 100;
    job.status = "skipped";
    job.message =
      savedBytes <= 0
        ? "Datei war bereits optimal — Original behalten."
        : `Nur ${savedPct.toFixed(1)}% Ersparnis (unter Schwellenwert ${job.minSavingsPercent}%) — Original behalten.`;
    return;
  }

  // Commit safely: optional backup + atomic rename + DB update
  const originalPath = item.filePath;
  if (job.keepOriginal) {
    const backupPath = `${originalPath}.orig.bak`;
    if (!existsSync(backupPath)) {
      await rename(originalPath, backupPath);
    }
    await rename(tmpPath, targetPath);
  } else {
    await rename(tmpPath, targetPath);
  }
  activeTmpPath = null;

  await prisma.mediaItem.update({
    where: { id: item.id },
    data: {
      filePath: targetPath,
      container: newProbe.container ?? "mp4",
      videoCodec: newProbe.videoCodec ?? item.videoCodec,
      audioCodec: newProbe.audioCodec ?? item.audioCodec,
      width: newProbe.width ?? item.width,
      height: newProbe.height ?? item.height,
      durationSec: newProbe.durationSec ?? item.durationSec,
      sizeBytes: BigInt(newStat.size),
    },
  });

  // Remove old file only AFTER target exists and DB points to targetPath
  if (!job.keepOriginal && targetPath !== originalPath && existsSync(originalPath)) {
    await unlink(originalPath).catch(() => {});
  }

  job.newBytes = newStat.size;
  job.savedBytes = Math.max(0, savedBytes);
  job.progressPct = 100;
  job.etaSec = 0;
  job.status = "done";
  job.message =
    savedBytes > 0
      ? `${savedPct.toFixed(1)}% gespart (${(newProbe.videoCodec ?? "mp4").toUpperCase()})`
      : "Als MP4 Faststart umgepackt";
  state.totalSavedBytes += job.savedBytes;
}

async function processQueue(): Promise<void> {
  if (processing) return;
  processing = true;
  state.running = true;

  try {
    while (state.queue.length > 0) {
      const next = state.queue.shift()!;
      state.activeJob = next;
      try {
        await runSingleJob(next);
      } catch (err) {
        if (activeTmpPath && existsSync(activeTmpPath)) {
          await unlink(activeTmpPath).catch(() => {});
          activeTmpPath = null;
        }
        next.status = "failed";
        next.message = err instanceof Error ? err.message : "Unbekannter Fehler";
      } finally {
        next.finishedAt = new Date().toISOString();
        pushHistory(next);
        state.activeJob = null;
      }
    }
  } finally {
    processing = false;
    state.running = false;
    state.activeJob = null;
  }
}
