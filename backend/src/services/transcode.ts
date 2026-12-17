import { execFile, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import type { Response } from "express";

export type HwAccelMode = "auto" | "none" | "vaapi" | "nvenc" | "qsv" | "videotoolbox";
export type QualityPreset = "original" | "1080p" | "720p" | "480p" | "360p";

interface HwDetectionResult {
  available: HwAccelMode[];
  recommended: HwAccelMode;
  hasDriDevice: boolean;
}

let cachedHw: HwDetectionResult | null = null;

/**
 * Inspects installed ffmpeg encoders & Linux DRM render nodes once to detect
 * available GPU hardware transcoding engines (NVENC, VAAPI, QuickSync, VideoToolbox).
 */
export function detectHwAccel(): HwDetectionResult {
  if (cachedHw) return cachedHw;
  const available: HwAccelMode[] = ["none"];
  const hasDriDevice = existsSync("/dev/dri/renderD128");

  try {
    const res = spawnSync("ffmpeg", ["-hide_banner", "-encoders"], {
      encoding: "utf8",
      timeout: 3000,
    });
    const out = res.stdout ?? "";
    if (out.includes("h264_nvenc") && existsSync("/dev/nvidia0")) available.push("nvenc");
    if (out.includes("h264_vaapi") && hasDriDevice) available.push("vaapi");
    if (out.includes("h264_qsv") && hasDriDevice) available.push("qsv");
    if (out.includes("h264_videotoolbox") && process.platform === "darwin") available.push("videotoolbox");
  } catch {
    // ffmpeg unavailable
  }

  const recommended: HwAccelMode =
    available.includes("nvenc")
      ? "nvenc"
      : available.includes("videotoolbox")
        ? "videotoolbox"
        : available.includes("qsv")
          ? "qsv"
          : available.includes("vaapi")
            ? "vaapi"
            : "none";

  cachedHw = { available, recommended, hasDriDevice };
  return cachedHw;
}

const QUALITY_MAP: Record<Exclude<QualityPreset, "original">, { height: number; bitrate: string }> = {
  "1080p": { height: 1080, bitrate: "12000k" },
  "720p": { height: 720, bitrate: "6000k" },
  "480p": { height: 480, bitrate: "2500k" },
  "360p": { height: 360, bitrate: "1200k" },
};

export interface TranscodeOptions {
  quality?: QualityPreset;
  audioIndex?: number;
  hwAccel?: HwAccelMode;
}

/**
 * Transcodes on-demand to fragmented MP4 (fMP4) streamed over HTTP, supporting
 * GPU hardware acceleration (NVENC/VAAPI/QSV/VideoToolbox), quality scaling,
 * and multi-audio track selection.
 */
let activeStreams = 0;
const MAX_STREAMS = Math.max(1, Number(process.env.MAX_TRANSCODES) || 2);

/** Prüft, ob das Bild unverändert übernommen werden kann (H.264, 8 Bit) und liefert die Keyframe-Zeit vor `startSec`. */
function probeCopy(filePath: string, startSec: number): Promise<{ canCopy: boolean; keyframe: number }> {
  return new Promise((resolve) => {
    execFile(
      "ffprobe",
      [
        "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,pix_fmt",
        "-of", "default=nw=1",
        filePath,
      ],
      { timeout: 8000 },
      (err, out) => {
        const codec = /codec_name=(\S+)/.exec(String(out))?.[1];
        const pix = /pix_fmt=(\S+)/.exec(String(out))?.[1] ?? "";
        const canCopy = !err && codec === "h264" && /^(yuvj?420p)$/.test(pix);
        if (!canCopy || startSec <= 0) return resolve({ canCopy, keyframe: 0 });
        execFile(
          "ffprobe",
          ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-read_intervals", `${startSec}%+#1`, "-of", "csv=p=0", filePath],
          { timeout: 8000 },
          (e2, o2) => {
            const k = parseFloat(String(o2).split("\n")[0]);
            resolve({ canCopy: !e2 && Number.isFinite(k), keyframe: Number.isFinite(k) ? k : 0 });
          },
        );
      },
    );
  });
}

export async function streamTranscoded(
  filePath: string,
  startSec: number,
  res: Response,
  opts: TranscodeOptions = {},
) {
  if (activeStreams >= MAX_STREAMS) {
    res.status(503).json({ error: "Zu viele gleichzeitige Umwandlungen – bitte kurz warten." });
    return;
  }
  activeStreams++;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      activeStreams--;
    }
  };
  res.on("close", release);
  const probe = !opts.quality || opts.quality === "original" ? await probeCopy(filePath, startSec) : { canCopy: false, keyframe: 0 };
  if (res.destroyed || res.writableEnded) return;

  const hw = opts.hwAccel === "auto" || !opts.hwAccel ? detectHwAccel().recommended : opts.hwAccel;
  const quality = opts.quality && opts.quality !== "original" ? QUALITY_MAP[opts.quality] : null;
  const audioIdx = typeof opts.audioIndex === "number" && opts.audioIndex >= 0 ? opts.audioIndex : 0;

  const preInputArgs: string[] = [];
  const videoCodecArgs: string[] = [];
  const copyVideo = probe.canCopy;

  // H.264 wird unverändert übernommen (kaum CPU, kein Qualitätsverlust); Start immer am Keyframe, damit Bild und Ton gleichzeitig beginnen.
  // Alles andere (HEVC, 10 Bit, Qualitätsstufe) wird ohne B-Frames neu kodiert.
  if (copyVideo) {
    videoCodecArgs.push("-c:v", "copy");
  } else if (hw === "vaapi" && existsSync("/dev/dri/renderD128")) {
    preInputArgs.push("-vaapi_device", "/dev/dri/renderD128");
    const vf = quality ? `format=nv12,hwupload,scale_vaapi=-2:${quality.height}` : "format=nv12,hwupload";
    videoCodecArgs.push("-vf", vf, "-c:v", "h264_vaapi");
  } else if (hw === "nvenc") {
    if (quality) videoCodecArgs.push("-vf", `scale=-2:${quality.height}`);
    videoCodecArgs.push("-pix_fmt", "yuv420p", "-c:v", "h264_nvenc", "-preset", "p4", "-bf", "0");
  } else if (hw === "qsv") {
    if (quality) videoCodecArgs.push("-vf", `scale=-2:${quality.height}`);
    videoCodecArgs.push("-pix_fmt", "nv12", "-c:v", "h264_qsv", "-preset", "veryfast", "-bf", "0");
  } else if (hw === "videotoolbox") {
    if (quality) videoCodecArgs.push("-vf", `scale=-2:${quality.height}`);
    videoCodecArgs.push("-pix_fmt", "yuv420p", "-c:v", "h264_videotoolbox");
  } else {
    if (quality) videoCodecArgs.push("-vf", `scale=-2:${quality.height}`);
    // 10-bit / HDR sources must be converted to 8-bit 4:2:0 or browsers refuse the stream.
    videoCodecArgs.push("-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-bf", "0");
  }

  if (!quality && !copyVideo) {
    // Keine Qualitätsstufe gewählt = möglichst originalgetreu (sonst wirkt das Bild verwaschen).
    if (hw === "vaapi" && existsSync("/dev/dri/renderD128")) videoCodecArgs.push("-qp", "19");
    else if (hw === "nvenc") videoCodecArgs.push("-rc", "vbr", "-cq", "19", "-b:v", "0");
    else if (hw === "qsv") videoCodecArgs.push("-global_quality", "19");
    else if (hw === "videotoolbox") videoCodecArgs.push("-b:v", "16M");
    else videoCodecArgs.push("-crf", "21");
  }

  if (quality) {
    videoCodecArgs.push("-b:v", quality.bitrate, "-maxrate", quality.bitrate, "-bufsize", "16000k");
  }

  const args = [
    ...preInputArgs,
    // Beim Umpacken nur ~2x schneller als Echtzeit lesen: Der Browser puffert sonst den ganzen Film und zieht Gigabytes vom NAS.
    ...(copyVideo ? ["-readrate", "2"] : []),
    "-ss",
    String(copyVideo ? probe.keyframe : Math.max(0, startSec)),
    "-i",
    filePath,
    "-map",
    "0:v:0",
    "-map",
    `0:a:${audioIdx}?`,
    ...videoCodecArgs,
    // Kurze Keyframe-Abstände: der Browser bekommt schon nach ~2 s Bild statt erst nach ~10 s.
    ...(copyVideo ? [] : ["-g", "48", "-keyint_min", "48"]),
    "-flush_packets",
    "1",
    "-af",
    "aresample=async=1:first_pts=0",
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-movflags",
    "frag_keyframe+empty_moov+default_base_moof+negative_cts_offsets",
    "-f",
    "mp4",
    "pipe:1",
  ];

  res.setHeader("Content-Type", "video/mp4");
  const proc = spawn("nice", ["-n", "10", "ffmpeg", "-hide_banner", "-loglevel", "error", ...args]);

  proc.stdout.pipe(res);
  proc.stderr.on("data", () => {
    // ffmpeg progress output suppressed
  });

  const cleanup = () => {
    release();
    if (!proc.killed) proc.kill("SIGKILL");
  };
  res.on("close", cleanup);
  proc.on("error", cleanup);
}
