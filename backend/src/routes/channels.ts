import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import { buildGuide, eligibleItemsForChannel, isChannelOnAir, resolveNowPlaying } from "../services/channelSchedule.js";
import { streamTranscoded } from "../services/transcode.js";

export const channelsRouter = Router();
channelsRouter.use(requireAuth);

channelsRouter.get("/", asyncHandler( async (_req, res) => {
  const channels = await prisma.channel.findMany({ orderBy: { order: "asc" } });
  res.json(channels.map((c) => ({ ...c, onAir: isChannelOnAir(c) })));
}));

channelsRouter.get("/:slug/now", asyncHandler( async (req, res) => {
  const channel = await prisma.channel.findUnique({ where: { slug: req.params.slug } });
  if (!channel) return res.status(404).json({ error: "Channel not found" });
  if (!isChannelOnAir(channel)) return res.json({ onAir: false, current: null });

  const items = await eligibleItemsForChannel(channel);
  const now = resolveNowPlaying(items, channel.id);
  if (!now) return res.json({ onAir: false, current: null });

  res.json({
    onAir: true,
    current: { item: now.slot.item, positionSec: now.positionSec, endsAt: now.endsAt },
    next: now.next,
  });
}));

channelsRouter.get("/:slug/guide", asyncHandler( async (req, res) => {
  const channel = await prisma.channel.findUnique({ where: { slug: req.params.slug } });
  if (!channel) return res.status(404).json({ error: "Channel not found" });
  if (!isChannelOnAir(channel)) return res.json([]);

  const items = await eligibleItemsForChannel(channel);
  const hours = Math.min(48, Number(req.query.hours) || 12);
  res.json(buildGuide(items, channel.id, hours));
}));

// Live playback: transcodes the currently-scheduled item starting from its
// live position, so tuning in genuinely joins mid-playback like broadcast TV.
channelsRouter.get("/:slug/stream", asyncHandler( async (req, res) => {
  const channel = await prisma.channel.findUnique({ where: { slug: req.params.slug } });
  if (!channel || !isChannelOnAir(channel)) return res.status(404).json({ error: "Channel not on air" });

  const items = await eligibleItemsForChannel(channel);
  const now = resolveNowPlaying(items, channel.id);
  if (!now) return res.status(404).json({ error: "Nothing scheduled" });

  const item = await prisma.mediaItem.findUnique({ where: { id: now.slot.item.id } });
  if (!item) return res.status(404).json({ error: "Not found" });

  streamTranscoded(item.filePath, now.positionSec, res);
}));

const channelSchema = z.object({
  name: z.string().min(1).max(60),
  description: z.string().max(300).nullable().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  kind: z.enum(["MIXED", "MOVIES", "SERIES", "GENRE", "SEASONAL"]),
  genres: z.string().max(200).nullable().optional(),
  seasonId: z.string().max(60).nullable().optional(),
  order: z.number().int().optional(),
});

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "channel"
  );
}

channelsRouter.post("/", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = channelSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  let slug = slugify(parsed.data.name);
  let suffix = 1;
  while (await prisma.channel.findUnique({ where: { slug } })) {
    slug = `${slugify(parsed.data.name)}-${++suffix}`;
  }

  const maxOrder = await prisma.channel.aggregate({ _max: { order: true } });
  const channel = await prisma.channel.create({
    data: { ...parsed.data, slug, order: parsed.data.order ?? (maxOrder._max.order ?? 0) + 1 },
  });
  res.status(201).json(channel);
}));

channelsRouter.patch("/:id", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = channelSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const channel = await prisma.channel.update({ where: { id: req.params.id }, data: parsed.data });
  res.json(channel);
}));

channelsRouter.delete("/:id", requireAdmin, asyncHandler( async (req, res) => {
  await prisma.channel.delete({ where: { id: req.params.id } });
  res.status(204).end();
}));
