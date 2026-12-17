import { createWriteStream, existsSync, mkdirSync } from "node:fs";
import { readdir, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import { MEDIA_ROOT, ensureMediaRoot, resolveConfinedMediaPath } from "../config.js";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler  } from "../middleware/auth.js";
import { enrichMediaItem } from "../services/metadata.js";
import { IMAGE_EXTENSIONS } from "../services/posters.js";
import { scanLibrary } from "../services/scanner.js";

const VIDEO_EXTENSIONS = new Set([
  ".mp4", ".mkv", ".avi", ".mov", ".webm", ".m4v",
  ".ts", ".m2ts", ".wmv", ".flv", ".mpg", ".mpeg", ".ogv",
]);
// Per-file upload cap. Full-length films are often bigger than 2 GB, so allow
// raising it via MAX_UPLOAD_GB without a rebuild.
const MAX_UPLOAD_GB = Math.max(1, Number(process.env.MAX_UPLOAD_GB ?? 10) || 10);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_GB * 1024 * 1024 * 1024;
const MAX_CHUNK_BYTES = 24 * 1024 * 1024;
const UPLOAD_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

function sanitizeFilename(raw: string, libraryType?: string): string | null {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Keep original if not URI-encoded
  }
  const base = path.basename(decoded).replace(/[\x00-\x1f<>:"/\\|?*]+/g, "_").trim();
  if (!base || base.startsWith(".")) return null;
  const ext = path.extname(base).toLowerCase();
  if (libraryType === "PHOTOS") {
    if (!IMAGE_EXTENSIONS.has(ext) && !VIDEO_EXTENSIONS.has(ext)) return null;
  } else if (!VIDEO_EXTENSIONS.has(ext)) {
    return null;
  }
  return base.slice(0, 200);
}

/** Optional sub-folder inside a library (e.g. "Breaking Bad/Staffel 01") from the x-subdir header. */
function resolveTargetDir(libraryPath: string, rawSubdir: string | undefined): string | null {
  const base = path.resolve(libraryPath);
  if (!rawSubdir) return base;
  let decoded = rawSubdir;
  try {
    decoded = decodeURIComponent(rawSubdir);
  } catch {
    // keep as is
  }
  const parts = decoded
    .split(/[\\/]+/)
    .map((p) => p.replace(/[\x00-\x1f<>:"|?*]+/g, "_").trim())
    .filter((p) => p && p !== "." && p !== ".." && !p.startsWith("."));
  if (parts.length > 4) return null;
  const dir = path.resolve(base, ...parts.map((p) => p.slice(0, 120)));
  return dir === base || dir.startsWith(base + path.sep) ? dir : null;
}

export const librariesRouter = Router();
librariesRouter.use(requireAuth);

librariesRouter.get("/", asyncHandler(async (_req, res) => {
  const libraries = await prisma.library.findMany({
    include: { _count: { select: { items: true } } },
  });
  res.json(libraries);
}));

// Admin folder browser — lets Docker / NAS admins pick mounted folders inside MEDIA_ROOT
// (e.g. /media/movies, /media/shows) without guessing container paths.
librariesRouter.get("/browse", requireAdmin, asyncHandler(async (req, res) => {
  ensureMediaRoot();
  const requested = typeof req.query.path === "string" ? req.query.path : undefined;
  let current: string;
  try {
    current = resolveConfinedMediaPath(requested);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Invalid path" });
  }

  try {
    const entries = await readdir(current, { withFileTypes: true });
    const directories: { name: string; path: string }[] = [];
    let videoCount = 0;

    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        directories.push({ name: entry.name, path: path.join(current, entry.name) });
      } else if (VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        videoCount++;
      }
    }
    directories.sort((a, b) => a.name.localeCompare(b.name));

    const parentCandidate = path.dirname(current);
    let parent: string | null = null;
    if (parentCandidate !== current) {
      if (!MEDIA_ROOT || parentCandidate === MEDIA_ROOT || parentCandidate.startsWith(MEDIA_ROOT + path.sep)) {
        parent = parentCandidate;
      }
    }

    res.json({ current, parent, mediaRoot: MEDIA_ROOT, directories, videoCount });
  } catch {
    res.status(404).json({ error: `Directory not accessible: ${current}`, mediaRoot: MEDIA_ROOT });
  }
}));

const createLibrarySchema = z.object({
  name: z.string().min(1).max(80),
  path: z.string().min(1),
  type: z.enum(["MOVIES", "SHOWS", "PHOTOS"]),
});

librariesRouter.post("/", requireAdmin, asyncHandler(async (req, res) => {
  ensureMediaRoot();
  const parsed = createLibrarySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  let resolvedPath: string;
  try {
    resolvedPath = resolveConfinedMediaPath(parsed.data.path);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : "Invalid path" });
  }

  // Auto-create subfolder inside MEDIA_ROOT so users uploading from Mac/PC Finder work immediately.
  if (MEDIA_ROOT && (resolvedPath === MEDIA_ROOT || resolvedPath.startsWith(MEDIA_ROOT + path.sep))) {
    try {
      mkdirSync(resolvedPath, { recursive: true });
    } catch {
      // Ignore if read-only volume
    }
  }

  const existing = await prisma.library.findUnique({ where: { path: resolvedPath } });
  if (existing) {
    return res.status(409).json({ error: "A library with this path already exists" });
  }

  const library = await prisma.library.create({
    data: { name: parsed.data.name, path: resolvedPath, type: parsed.data.type },
  });
  res.status(201).json(library);
}));

// Stream-upload a local video file (from Mac Finder / Windows Explorer) directly into a library folder.
librariesRouter.post("/:id/upload", requireAdmin, asyncHandler(async (req, res) => {
  const library = await prisma.library.findUnique({ where: { id: req.params.id } });
  if (!library) return res.status(404).json({ error: "Library not found" });

  const rawName = req.header("x-filename") ?? "";
  const safeName = sanitizeFilename(rawName, library.type);
  if (!safeName) {
    return res.status(400).json({ error: "Unsupported file type. Allowed: mp4, mkv, mov, webm, m4v, avi, ts" });
  }

  const targetDir = resolveTargetDir(library.path, req.header("x-subdir"));
  if (!targetDir) return res.status(400).json({ error: "Invalid sub-folder" });
  mkdirSync(targetDir, { recursive: true });
  const destPath = path.resolve(targetDir, safeName);
  if (path.dirname(destPath) !== targetDir) {
    return res.status(400).json({ error: "Invalid destination path" });
  }

  let receivedBytes = 0;
  let aborted = false;
  const out = createWriteStream(destPath);

  req.on("data", (chunk: Buffer) => {
    receivedBytes += chunk.length;
    if (receivedBytes > MAX_UPLOAD_BYTES && !aborted) {
      aborted = true;
      out.destroy();
      unlink(destPath).catch(() => {});
      if (!res.headersSent) res.status(413).json({ error: `File exceeds ${MAX_UPLOAD_GB} GB upload limit (set MAX_UPLOAD_GB to raise)` });
      req.destroy();
    }
  });

  req.on("close", () => {
    if (req.complete || aborted) return;
    aborted = true;
    out.destroy();
    unlink(destPath).catch(() => {});
  });

  req.on("error", () => {
    aborted = true;
    out.destroy();
    unlink(destPath).catch(() => {});
    if (!res.headersSent) res.status(500).json({ error: "Upload interrupted" });
  });

  out.on("error", () => {
    aborted = true;
    unlink(destPath).catch(() => {});
    if (!res.headersSent) res.status(500).json({ error: "Failed to write file to library folder" });
  });

  out.on("finish", () => {
    if (aborted || res.headersSent) return;
    res.status(201).json({ filename: safeName, sizeBytes: receivedBytes });
  });

  req.pipe(out);
}));

// Chunked upload for large video files so reverse proxies with low request-body limits
// (e.g. Cloud Run 32 MB, Cloudflare, nginx) never reject uploads with HTTP 413.
librariesRouter.post("/:id/upload-chunk", requireAdmin, asyncHandler(async (req, res) => {
  const library = await prisma.library.findUnique({ where: { id: req.params.id } });
  if (!library) return res.status(404).json({ error: "Library not found" });

  const rawName = req.header("x-filename") ?? "";
  const safeName = sanitizeFilename(rawName, library.type);
  if (!safeName) {
    return res.status(400).json({ error: "Unsupported file type. Allowed: mp4, mkv, mov, webm, m4v, avi, ts" });
  }

  const uploadId = (req.header("x-upload-id") ?? "").trim();
  if (!UPLOAD_ID_RE.test(uploadId)) {
    return res.status(400).json({ error: "Invalid upload ID" });
  }

  const chunkIndex = Number(req.header("x-chunk-index"));
  const totalChunks = Number(req.header("x-total-chunks"));
  const chunkOffset = Number(req.header("x-chunk-offset") ?? "0");
  const totalSize = Number(req.header("x-total-size") ?? "0");

  if (
    !Number.isInteger(chunkIndex) ||
    !Number.isInteger(totalChunks) ||
    totalChunks < 1 ||
    totalChunks > 20_000 ||
    chunkIndex < 0 ||
    chunkIndex >= totalChunks ||
    !Number.isInteger(chunkOffset) ||
    chunkOffset < 0 ||
    chunkOffset > MAX_UPLOAD_BYTES
  ) {
    return res.status(400).json({ error: "Invalid chunk metadata" });
  }

  if (Number.isFinite(totalSize) && totalSize > MAX_UPLOAD_BYTES) {
    return res.status(413).json({
      error: `File exceeds ${MAX_UPLOAD_GB} GB upload limit (set MAX_UPLOAD_GB to raise)`,
    });
  }

  const targetDir = resolveTargetDir(library.path, req.header("x-subdir"));
  if (!targetDir) return res.status(400).json({ error: "Invalid sub-folder" });
  mkdirSync(targetDir, { recursive: true });
  const destPath = path.resolve(targetDir, safeName);
  const partPath = path.resolve(targetDir, `.upload-${uploadId}.part`);
  if (path.dirname(destPath) !== targetDir || path.dirname(partPath) !== targetDir) {
    return res.status(400).json({ error: "Invalid destination path" });
  }

  if (chunkIndex > 0 && !existsSync(partPath)) {
    return res.status(404).json({ error: "Upload session expired or missing — please retry" });
  }

  let receivedBytes = 0;
  let aborted = false;
  const out = createWriteStream(partPath, chunkIndex === 0 ? { flags: "w" } : { flags: "r+", start: chunkOffset });

  req.on("data", (chunk: Buffer) => {
    receivedBytes += chunk.length;
    if ((receivedBytes > MAX_CHUNK_BYTES || chunkOffset + receivedBytes > MAX_UPLOAD_BYTES) && !aborted) {
      aborted = true;
      out.destroy();
      unlink(partPath).catch(() => {});
      if (!res.headersSent) {
        res.status(413).json({
          error: `File exceeds ${MAX_UPLOAD_GB} GB upload limit (set MAX_UPLOAD_GB to raise)`,
        });
      }
      req.destroy();
    }
  });

  req.on("close", () => {
    if (req.complete || aborted) return;
    aborted = true;
    out.destroy();
  });

  req.on("error", () => {
    aborted = true;
    out.destroy();
    if (!res.headersSent) res.status(500).json({ error: "Chunk upload interrupted" });
  });

  out.on("error", () => {
    aborted = true;
    if (!res.headersSent) res.status(500).json({ error: "Failed to write chunk to library folder" });
  });

  out.on("finish", async () => {
    if (aborted || res.headersSent) return;
    if (chunkIndex === totalChunks - 1) {
      try {
        await rename(partPath, destPath);
        const st = await stat(destPath);
        res.status(201).json({ filename: safeName, sizeBytes: st.size });
      } catch {
        unlink(partPath).catch(() => {});
        if (!res.headersSent) res.status(500).json({ error: "Failed to finalize uploaded file" });
      }
    } else {
      res.status(200).json({ ok: true, chunkIndex, receivedBytes });
    }
  });

  req.pipe(out);
}));

librariesRouter.delete("/:id/upload-chunk/:uploadId", requireAdmin, asyncHandler(async (req, res) => {
  const library = await prisma.library.findUnique({ where: { id: req.params.id } });
  if (!library) return res.status(404).json({ error: "Library not found" });
  const uploadId = (req.params.uploadId ?? "").trim();
  if (!UPLOAD_ID_RE.test(uploadId)) return res.status(400).json({ error: "Invalid upload ID" });
  const targetDir = path.resolve(library.path);
  const partPath = path.resolve(targetDir, `.upload-${uploadId}.part`);
  if (path.dirname(partPath) === targetDir) {
    await unlink(partPath).catch(() => {});
  }
  res.status(204).end();
}));

librariesRouter.post("/:id/scan", requireAdmin, asyncHandler(async (req, res) => {
  try {
    const result = await scanLibrary(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(404).json({ error: "Library not found or scan failed", detail: String(err) });
  }
}));

librariesRouter.post("/:id/fetch-metadata", requireAdmin, asyncHandler(async (req, res) => {
  const items = await prisma.mediaItem.findMany({
    where: { libraryId: req.params.id },
    select: { id: true },
  });
  let updated = 0;
  for (const item of items) {
    try {
      const ok = await enrichMediaItem(item.id);
      if (ok) updated++;
    } catch {
      // continue enriching remaining items
    }
  }
  res.json({ updated, total: items.length });
}));

librariesRouter.delete("/:id", requireAdmin, asyncHandler(async (req, res) => {
  const items = await prisma.mediaItem.findMany({
    where: { libraryId: req.params.id },
    select: { id: true },
  });
  const itemIds = items.map((i) => i.id);
  if (itemIds.length > 0) {
    await prisma.progress.deleteMany({ where: { mediaItemId: { in: itemIds } } });
    await prisma.watchlist.deleteMany({ where: { mediaItemId: { in: itemIds } } });
    await prisma.watchRoom.deleteMany({ where: { mediaItemId: { in: itemIds } } });
    await prisma.mediaItem.deleteMany({ where: { libraryId: req.params.id } });
  }
  await prisma.library.delete({ where: { id: req.params.id } });
  res.status(204).end();
}));
