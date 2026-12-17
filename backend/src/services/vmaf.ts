// VMAF-targeted encoding.
//
// Plain CRF presets pick one quality guess for every file. This module instead
// measures actual perceived quality: it encodes a short sample of the film at
// several CRF values, scores each against the original with libvmaf, and keeps
// the smallest encode that still meets the requested VMAF. That is the same
// mechanism commercial "AI compression" tools use — no neural codec involved,
// just quality measurement plus the modern AV1/HEVC encoders.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type VmafCodec = "av1" | "hevc";

export interface VmafTarget {
  /** Minimum mean VMAF the output must reach (0–100). 95 ≈ visually indistinguishable. */
  target: number;
  codec: VmafCodec;
  /** Max output height; null keeps the source resolution. */
  maxHeight?: number | null;
}

export interface VmafTrial {
  crf: number;
  score: number;
  bytes: number;
}

export interface VmafSearchResult {
  crf: number;
  score: number;
  trials: VmafTrial[];
  sampleSec: number;
  /** False when even the lowest CRF couldn't reach the target quality. */
  reachedTarget: boolean;
}

const CODEC_RANGE: Record<VmafCodec, { lo: number; hi: number; presets: string[] }> = {
  // x265: CRF 0–51 (28 default). SVT-AV1: CRF 0–63 (35 default at preset 6).
  hevc: { lo: 16, hi: 40, presets: ["-preset", "medium", "-x265-params", "log-level=error"] },
  av1: { lo: 20, hi: 62, presets: ["-preset", "6"] },
};

function scaleFilter(maxHeight: number | null | undefined): string[] {
  if (!maxHeight) return [];
  return ["-vf", `scale=-2:'min(${maxHeight},ih)'`];
}

function encodeSampleArgs(
  input: string,
  output: string,
  codec: VmafCodec,
  crf: number,
  sampleStart: number,
  sampleSec: number,
  maxHeight: number | null | undefined,
): string[] {
  const range = CODEC_RANGE[codec];
  const args = [
    "-y", "-hide_banner", "-loglevel", "error",
    // -ss/-t BEFORE -i = fast seek. The VMAF comparison reads the original with
    // the identical seek, so reference and encode cover the same frames; using
    // an accurate seek here made the two disagree by a frame or two and wrecked
    // the score (a normal curve flattened to ~1 point across 6x file size).
    "-ss", String(sampleStart),
    "-t", String(sampleSec),
    "-i", input,
    "-map", "0:v:0",
    "-an",
    ...scaleFilter(maxHeight),
  ];
  if (codec === "av1") {
    args.push("-c:v", "libsvtav1", "-crf", String(crf), ...range.presets, "-pix_fmt", "yuv420p");
  } else {
    args.push("-c:v", "libx265", "-crf", String(crf), ...range.presets, "-pix_fmt", "yuv420p", "-tag:v", "hvc1");
  }
  args.push("-f", "mp4", output);
  return args;
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args);
    let stderr = "";
    proc.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited ${code}: ${stderr.trim().split("\n").pop()}`));
    });
  });
}

async function vmafScore(reference: string, distorted: string, sampleStart: number, sampleSec: number): Promise<number> {
  const logPath = path.join(path.dirname(distorted), `vmaf-${path.basename(distorted)}.json`);
  // Reference and encode are both cut with the same fast input seek, and both
  // sides are normalised to yuv420p/AVTB before the comparison. Framesync then
  // pairs frame 1 with frame 1 instead of drifting (a mismatch there made even
  // a heavily blurred copy score ~87).
  await run("ffmpeg", [
    "-hide_banner", "-loglevel", "error",
    "-ss", String(sampleStart),
    "-t", String(sampleSec),
    "-i", reference,
    "-i", distorted,
    "-lavfi",
    `[0:v]format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[a];` +
      `[1:v]format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[b];` +
      `[a][b]libvmaf=log_fmt=json:log_path=${logPath}`,
    "-f", "null", "-",
  ]);
  const data = JSON.parse(await readFile(logPath, "utf8")) as {
    pooled_metrics?: { vmaf?: { mean?: number } };
  };
  const mean = data.pooled_metrics?.vmaf?.mean;
  if (typeof mean !== "number") throw new Error("VMAF lieferte keinen Score");
  return mean;
}

/**
 * Picks a sample window that actually represents the film, by measuring
 * brightness at a few points and keeping the brightest one. VMAF is notoriously
 * blind on near-black scenes (everything scores ~77), so sampling a dark night
 * scene would make the search useless and could pick a far too low quality.
 */
async function pickSampleWindow(
  inputPath: string,
  durationSec: number | null,
): Promise<{ start: number; len: number }> {
  const len = Math.min(20, durationSec ? Math.max(6, Math.floor(durationSec / 4)) : 20);
  if (!durationSec || durationSec <= len * 3) return { start: 0, len };

  const candidates: number[] = [];
  const count = 6;
  for (let i = 1; i <= count; i++) {
    candidates.push(Math.floor((durationSec * i) / (count + 1)));
  }

  let bestStart = candidates[0];
  let bestY = -1;
  for (const start of candidates) {
    const y = await averageLuma(inputPath, start, Math.min(2, len));
    if (y > bestY) {
      bestY = y;
      bestStart = start;
    }
  }
  return { start: bestStart, len };
}

function averageLuma(inputPath: string, startSec: number, lenSec: number): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn("ffmpeg", [
      "-hide_banner", "-loglevel", "info",
      "-ss", String(startSec), "-t", String(lenSec),
      "-i", inputPath,
      "-vf", "signalstats,metadata=print:file=-",
      "-frames:v", "3", "-f", "null", "-",
    ]);
    let out = "";
    proc.stdout.on("data", (c) => (out += c.toString()));
    proc.on("error", () => resolve(0));
    proc.on("close", () => {
      const m = out.match(/YAVG=([\d.]+)/);
      resolve(m ? Number(m[1]) : 0);
    });
  });
}

/**
 * Finds the highest CRF whose sample still reaches `target` VMAF. Binary search
 * over the codec range, at most 4 encodes (~a few minutes per film).
 */
export async function findCrfForVmaf(
  inputPath: string,
  opts: VmafTarget & { durationSec: number | null; threads: number },
  onProgress?: (msg: string, pct: number) => void,
): Promise<VmafSearchResult> {
  const range = CODEC_RANGE[opts.codec];
  const { start: sampleStart, len: sampleSec } = await pickSampleWindow(inputPath, opts.durationSec);

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "movpot-vmaf-"));
  const trials: VmafTrial[] = [];
  let lo = range.lo;
  let hi = range.hi;
  let best: VmafTrial | null = null;

  try {
    for (let round = 0; round < 4; round++) {
      const crf = Math.round((lo + hi) / 2);
      onProgress?.(`Qualität messen … CRF ${crf}`, Math.round(((round + 0.5) / 4) * 100));
      const out = path.join(tmpDir, `trial-${crf}.mp4`);
      await run("ffmpeg", encodeSampleArgs(inputPath, out, opts.codec, crf, sampleStart, sampleSec, opts.maxHeight));
      const size = (await stat(out)).size;
      const score = await vmafScore(inputPath, out, sampleStart, sampleSec);
      trials.push({ crf, score: Number(score.toFixed(2)), bytes: size });
      await rm(out, { force: true });

      if (score >= opts.target) {
        best = trials[trials.length - 1];
        lo = crf + 1;
      } else {
        hi = crf - 1;
      }
      if (lo > hi) break;
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }

  if (!best) {
    // The target is out of reach for this source even at the lowest CRF. Return
    // the highest-scoring trial (lowest CRF) so the caller can decide; it must
    // not silently encode at a quality the user never asked for.
    const fallback = trials.reduce((a, b) => (a.score >= b.score ? a : b));
    return { crf: fallback.crf, score: fallback.score, trials, sampleSec, reachedTarget: false };
  }
  return { crf: best.crf, score: best.score, trials, sampleSec, reachedTarget: true };
}

/** True when this ffmpeg build can compute VMAF. */
export function detectVmafSupport(encodersOut: string, filtersOut: string): boolean {
  return filtersOut.includes("libvmaf") && (encodersOut.includes("libx265") || encodersOut.includes("libsvtav1"));
}
