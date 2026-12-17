import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, requireAdmin, requireAuth } from "../middleware/auth.js";

export const usersRouter = Router();
usersRouter.use(requireAuth, requireAdmin);

const avatarSchema = z.string().regex(/^[a-z0-9_-]{1,32}$/).nullable();

// Admin profile management: lists only viewer profiles (isAdmin: false).
// The singleton admin credential is managed separately via /api/auth/admin-password.
usersRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const profiles = await prisma.user.findMany({
      where: { isAdmin: false },
      orderBy: { createdAt: "asc" },
      select: { id: true, username: true, avatar: true, pinHash: true, isAdmin: true, isProfile: true, createdAt: true },
    });
    res.json(profiles.map(({ pinHash, ...u }) => ({ ...u, hasPin: Boolean(pinHash) })));
  }),
);

const createProfileSchema = z.object({
  username: z.string().trim().min(1, "Profilname erforderlich.").max(32),
  avatar: avatarSchema.optional(),
});

usersRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const parsed = createProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ungültiger Profilname." });
    }
    const { username, avatar } = parsed.data;
    if (username.toLowerCase() === "admin") {
      return res.status(409).json({ error: "Dieser Profilname ist reserviert." });
    }
    const existing = await prisma.user.findUnique({ where: { username } });
    if (existing) {
      return res.status(409).json({ error: "Profilname ist bereits vergeben." });
    }
    const profile = await prisma.user.create({
      data: {
        username,
        passwordHash: "",
        isAdmin: false,
        isProfile: true,
        avatar: avatar ?? null,
      },
      select: { id: true, username: true, avatar: true, isAdmin: true, isProfile: true, createdAt: true },
    });
    res.status(201).json({ ...profile, hasPin: false });
  }),
);

const updateProfileSchema = z.object({
  username: z.string().trim().min(1).max(32).optional(),
  avatar: avatarSchema.optional(),
  clearPin: z.boolean().optional(),
});

usersRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." });
    }
    const target = await prisma.user.findFirst({ where: { id: req.params.id, isAdmin: false } });
    if (!target) {
      return res.status(404).json({ error: "Profil nicht gefunden." });
    }

    const data: { username?: string; avatar?: string | null; pinHash?: null } = {};
    if (parsed.data.username !== undefined) {
      if (parsed.data.username.toLowerCase() === "admin") {
        return res.status(409).json({ error: "Dieser Profilname ist reserviert." });
      }
      const taken = await prisma.user.findUnique({ where: { username: parsed.data.username } });
      if (taken && taken.id !== req.params.id) {
        return res.status(409).json({ error: "Profilname ist bereits vergeben." });
      }
      data.username = parsed.data.username;
    }
    if (parsed.data.avatar !== undefined) data.avatar = parsed.data.avatar;
    if (parsed.data.clearPin) data.pinHash = null;

    const updated = await prisma.user.update({
      where: { id: req.params.id },
      data,
      select: { id: true, username: true, avatar: true, pinHash: true, isAdmin: true, isProfile: true, createdAt: true },
    });
    const { pinHash, ...rest } = updated;
    res.json({ ...rest, hasPin: Boolean(pinHash) });
  }),
);

usersRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const target = await prisma.user.findFirst({ where: { id: req.params.id, isAdmin: false } });
    if (!target) {
      return res.status(404).json({ error: "Profil nicht gefunden." });
    }
    await prisma.progress.deleteMany({ where: { userId: target.id } });
    await prisma.watchlist.deleteMany({ where: { userId: target.id } });
    await prisma.rating.deleteMany({ where: { userId: target.id } });
    await prisma.mediaRequest.deleteMany({ where: { userId: target.id } });
    await prisma.trustedDevice.deleteMany({ where: { userId: target.id } });
    await prisma.user.delete({ where: { id: target.id } });
    res.status(204).end();
  }),
);
