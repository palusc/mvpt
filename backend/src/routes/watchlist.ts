import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth, asyncHandler } from "../middleware/auth.js";

export const watchlistRouter = Router();
watchlistRouter.use(requireAuth);

watchlistRouter.get("/", asyncHandler( async (req, res) => {
  const entries = await prisma.watchlist.findMany({
    where: { userId: req.user!.userId },
    orderBy: { addedAt: "desc" },
    include: { mediaItem: { include: { progress: { where: { userId: req.user!.userId } } } } },
  });
  res.json(
    entries.map((e) => ({
      ...e.mediaItem,
      sizeBytes: e.mediaItem.sizeBytes ? e.mediaItem.sizeBytes.toString() : null,
      progress: e.mediaItem.progress,
    })),
  );
}));

watchlistRouter.post("/:mediaItemId", asyncHandler( async (req, res) => {
  try {
    const entry = await prisma.watchlist.upsert({
      where: { userId_mediaItemId: { userId: req.user!.userId, mediaItemId: req.params.mediaItemId } },
      update: {},
      create: { userId: req.user!.userId, mediaItemId: req.params.mediaItemId },
    });
    res.status(201).json(entry);
  } catch (err) {
    // P2003 = FK violation (media item deleted/forged id) — client error,
    // never a crash. Express 5 would forward it, but older unhandled
    // rejections took the whole server down, so answer explicitly.
    const code = (err as { code?: string })?.code;
    if (code === "P2003" || code === "P2025") return res.status(404).json({ error: "Media item not found" });
    console.error("[watchlist] add failed:", err);
    res.status(500).json({ error: "Internal server error" });
  }
}));

watchlistRouter.delete("/:mediaItemId", asyncHandler( async (req, res) => {
  await prisma.watchlist
    .delete({
      where: { userId_mediaItemId: { userId: req.user!.userId, mediaItemId: req.params.mediaItemId } },
    })
    .catch(() => {});
  res.status(204).end();
}));
