import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";

export const collectionsRouter = Router();
collectionsRouter.use(requireAuth);

collectionsRouter.get("/", asyncHandler( async (_req, res) => {
  const collections = await prisma.collection.findMany({
    include: {
      _count: { select: { items: true } },
      // A few titles give the tile its artwork (franchise look: backdrop + logo + poster fan).
      items: {
        take: 4,
        orderBy: [{ year: "asc" }, { title: "asc" }],
        select: { id: true, title: true, year: true, posterUrl: true, backdropUrl: true, logoUrl: true },
      },
    },
    orderBy: { name: "asc" },
  });
  res.json(collections.filter((c) => c._count.items >= 2));
}));

collectionsRouter.get("/:id", asyncHandler( async (req, res) => {
  const collection = await prisma.collection.findUnique({
    where: { id: req.params.id },
    include: { items: { orderBy: { title: "asc" } } },
  });
  if (!collection) return res.status(404).json({ error: "Not found" });
  res.json({
    ...collection,
    items: collection.items.map((i) => ({ ...i, sizeBytes: i.sizeBytes ? i.sizeBytes.toString() : null })),
  });
}));

const renameSchema = z.object({ name: z.string().min(1).max(120) });

collectionsRouter.patch("/:id", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = renameSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const collection = await prisma.collection.update({ where: { id: req.params.id }, data: parsed.data });
  res.json(collection);
}));
