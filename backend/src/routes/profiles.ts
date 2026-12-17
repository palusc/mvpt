import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { asyncHandler, requireAuth } from "../middleware/auth.js";

export const profilesRouter = Router();
profilesRouter.use(requireAuth);

const publicAccount = (p: {
  id: string;
  username: string;
  isAdmin: boolean;
  avatar: string | null;
  isProfile: boolean;
  pinHash?: string | null;
}) => ({
  id: p.id,
  name: p.username,
  hasPin: Boolean(p.pinHash),
  isAdmin: p.isAdmin,
  avatar: p.avatar ?? null,
  legacyProfile: p.isProfile,
});

profilesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const me = await prisma.user.findUnique({ where: { id: req.user!.userId } });
    res.json({ max: 1, profiles: me ? [publicAccount(me)] : [] });
  }),
);

const avatarSchema = z.string().regex(/^[a-z0-9_-]{1,32}$/).nullable();

profilesRouter.patch(
  "/:id",
  asyncHandler(async (req, res) => {
    if (req.user!.userId !== req.params.id) {
      return res.status(403).json({ error: "Du kannst nur dein eigenes Profil bearbeiten." });
    }
    const parsed = z.object({ avatar: avatarSchema }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const user = await prisma.user.update({
      where: { id: req.params.id },
      data: { avatar: parsed.data.avatar },
    });
    res.json(publicAccount(user));
  }),
);
