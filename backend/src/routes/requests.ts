import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";

export const requestsRouter = Router();
requestsRouter.use(requireAuth);

const createRequestSchema = z.object({
  kind: z.enum(["MOVIE", "SERIES", "YOUTUBE", "CHANNEL", "OTHER"]).default("MOVIE"),
  title: z.string().trim().min(2).max(160),
  details: z.string().trim().max(1000).optional(),
});

const updateRequestSchema = z.object({
  status: z.enum(["OPEN", "APPROVED", "FULFILLED", "DECLINED"]).optional(),
  adminNote: z.string().trim().max(600).nullable().optional(),
});

// Admins see all user requests; viewers see their own requests
requestsRouter.get("/", asyncHandler( async (req, res) => {
  const where = req.user!.isAdmin ? {} : { userId: req.user!.userId };
  const items = await prisma.mediaRequest.findMany({
    where,
    orderBy: { createdAt: "desc" },
    include: {
      user: { select: { id: true, username: true } },
    },
  });
  res.json(items);
}));

// Any logged-in profile/user can submit a request ticket
requestsRouter.post("/", asyncHandler( async (req, res) => {
  const parsed = createRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const created = await prisma.mediaRequest.create({
    data: {
      userId: req.user!.userId,
      kind: parsed.data.kind,
      title: parsed.data.title,
      details: parsed.data.details || null,
    },
    include: {
      user: { select: { id: true, username: true } },
    },
  });
  res.status(201).json(created);
}));

// Admin updates status / adds reply note
requestsRouter.patch("/:id", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = updateRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const updated = await prisma.mediaRequest.update({
      where: { id: req.params.id },
      data: {
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.adminNote !== undefined ? { adminNote: parsed.data.adminNote || null } : {}),
      },
      include: {
        user: { select: { id: true, username: true } },
      },
    });
    res.json(updated);
  } catch {
    res.status(404).json({ error: "Anfrage nicht gefunden" });
  }
}));

// Owner (while OPEN) or Admin can delete a ticket
requestsRouter.delete("/:id", asyncHandler( async (req, res) => {
  const existing = await prisma.mediaRequest.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Anfrage nicht gefunden" });
  if (!req.user!.isAdmin && (existing.userId !== req.user!.userId || existing.status !== "OPEN")) {
    return res.status(403).json({ error: "Keine Berechtigung" });
  }
  await prisma.mediaRequest.delete({ where: { id: req.params.id } });
  res.status(204).end();
}));
