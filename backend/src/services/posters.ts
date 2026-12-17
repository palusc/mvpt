import { limitFfmpeg } from "./limiter.js";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../config.js";

export const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".avif",
  ".bmp",
  ".tif",
  ".tiff",
]);

const THUMB_DIR = path.join(DATA_DIR, "photo-thumbs");

/** Downscaled JPEG cache for photo libraries so grids stay fast with huge originals. */
async function ensureImageThumbnailInner(itemId: string, filePath: string): Promise<string | null> {
  mkdirSync(THUMB_DIR, { recursive: true });
  const safeId = itemId.replace(/[^a-zA-Z0-9_-]/g, "");
  const outPath = path.join(THUMB_DIR, `${safeId}.jpg`);
  if (existsSync(outPath)) return outPath;

  return new Promise((resolve) => {
    const proc = spawn("ffmpeg", [
      "-y",
      "-i",
      filePath,
      "-frames:v",
      "1",
      "-vf",
      "scale=640:-2:flags=lanczos",
      "-q:v",
      "3",
      outPath,
    ]);
    const timer = setTimeout(() => {
      if (!proc.killed) proc.kill("SIGKILL");
      resolve(null);
    }, 15_000);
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

/** Reads pixel dimensions from an image with ffprobe (works for all formats ffmpeg decodes). */
export function probeImageSize(filePath: string): Promise<{ width?: number; height?: number }> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height",
      "-of",
      "csv=p=0",
      filePath,
    ]);
    let out = "";
    proc.stdout.on("data", (chunk) => (out += chunk));
    proc.on("error", () => resolve({}));
    proc.on("close", () => {
      const [w, h] = out.trim().split(",").map(Number);
      resolve(Number.isFinite(w) && Number.isFinite(h) ? { width: w, height: h } : {});
    });
  });
}

export function ensureImageThumbnail(itemId: string, filePath: string): Promise<string | null> {
  return limitFfmpeg(() => ensureImageThumbnailInner(itemId, filePath));
}
