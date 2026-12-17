import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import { matchesAnyTerm, parseTerms } from "../services/channelSchedule.js";

export const playlistsRouter = Router();
playlistsRouter.use(requireAuth);

playlistsRouter.get("/", asyncHandler( async (_req, res) => {
  const playlists = await prisma.playlist.findMany({ orderBy: { order: "asc" } });
  res.json(playlists);
}));

playlistsRouter.get("/:id", asyncHandler( async (req, res) => {
  const playlist = await prisma.playlist.findUnique({ where: { id: req.params.id } });
  if (!playlist) return res.status(404).json({ error: "Not found" });

  const scope = typeof req.query.scope === "string" ? req.query.scope : "all";
  const terms = parseTerms(playlist.terms);
  const [items, libraries] = await Promise.all([
    prisma.mediaItem.findMany({
      orderBy: { title: "asc" },
      include: { progress: { where: { userId: req.user!.userId } } },
    }),
    prisma.library.findMany({ select: { id: true, type: true } }),
  ]);
  const libTypeMap = new Map(libraries.map((l) => [l.id, l.type]));
  const isSeries = (i: (typeof items)[number]) =>
    i.seasonNumber != null ||
    i.episodeNumber != null ||
    Boolean(i.showName && i.showName.trim().length > 0) ||
    libTypeMap.get(i.libraryId) === "SHOWS";

  const matched = items.filter((i) => {
    if (scope === "movies" && isSeries(i)) return false;
    if (scope === "series" && !isSeries(i)) return false;
    if (matchesAnyTerm(i, terms)) return true;
    const genreParts = (i.genre ?? "").split(/[,;/]/).map((g) => g.trim().toLowerCase()).filter(Boolean);
    const extraHaystack = `${i.cleanTitle ?? ""} ${i.showName ?? ""}`.toLowerCase();
    return terms.some((term) => {
      const t = term.toLowerCase();
      return genreParts.includes(t) || extraHaystack.includes(t);
    });
  });

  res.json({
    ...playlist,
    items: matched.map((i) => ({ ...i, sizeBytes: i.sizeBytes ? i.sizeBytes.toString() : null })),
  });
}));

const playlistSchema = z.object({
  name: z.string().min(1).max(60),
  description: z.string().max(300).nullable().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  terms: z.string().min(1).max(300),
  order: z.number().int().optional(),
});

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "playlist"
  );
}

playlistsRouter.post("/", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = playlistSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  let slug = slugify(parsed.data.name);
  let suffix = 1;
  while (await prisma.playlist.findUnique({ where: { slug } })) {
    slug = `${slugify(parsed.data.name)}-${++suffix}`;
  }

  const maxOrder = await prisma.playlist.aggregate({ _max: { order: true } });
  const playlist = await prisma.playlist.create({
    data: { ...parsed.data, slug, order: parsed.data.order ?? (maxOrder._max.order ?? 0) + 1 },
  });
  res.status(201).json(playlist);
}));

playlistsRouter.patch("/:id", requireAdmin, asyncHandler( async (req, res) => {
  const parsed = playlistSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const playlist = await prisma.playlist.update({ where: { id: req.params.id }, data: parsed.data });
  res.json(playlist);
}));

playlistsRouter.delete("/:id", requireAdmin, asyncHandler( async (req, res) => {
  await prisma.playlist.delete({ where: { id: req.params.id } });
  res.status(204).end();
}));
