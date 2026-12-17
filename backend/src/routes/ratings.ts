import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth, asyncHandler } from "../middleware/auth.js";

export const ratingsRouter = Router();
ratingsRouter.use(requireAuth);

// value: 1 = like (thumbs up), -1 = dislike. Same id again toggles off.
ratingsRouter.put("/:mediaItemId", asyncHandler( async (req, res) => {
  try {
    const value = req.body?.value === -1 ? -1 : 1;
    const userId = req.user!.userId;
    const mediaItemId = req.params.mediaItemId;

    const item = await prisma.mediaItem.findUnique({ where: { id: mediaItemId }, select: { id: true } });
    if (!item) return res.status(404).json({ error: "Media item not found" });

    const existing = await prisma.rating.findUnique({
      where: { userId_mediaItemId: { userId, mediaItemId } },
    });
    if (existing && existing.value === value) {
      await prisma.rating.delete({ where: { id: existing.id } });
      return res.json({ mediaItemId, value: 0 });
    }
    const entry = await prisma.rating.upsert({
      where: { userId_mediaItemId: { userId, mediaItemId } },
      update: { value },
      create: { userId, mediaItemId, value },
    });
    res.json({ mediaItemId, value: entry.value });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "P2003" || code === "P2025") return res.status(404).json({ error: "Media item not found" });
    console.error("[ratings] put failed:", err);
    res.status(500).json({ error: "Internal server error" });
  }
}));

ratingsRouter.get("/", asyncHandler( async (req, res) => {
  const rows = await prisma.rating.findMany({
    where: { userId: req.user!.userId },
    select: { mediaItemId: true, value: true },
  });
  res.json(rows);
}));
