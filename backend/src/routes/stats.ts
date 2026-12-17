import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth, asyncHandler } from "../middleware/auth.js";

export const statsRouter = Router();
statsRouter.use(requireAuth);

statsRouter.get("/overview", asyncHandler( async (_req, res) => {
  const [itemCount, libraryCount, userCount, aggregates] = await Promise.all([
    prisma.mediaItem.count(),
    prisma.library.count(),
    prisma.user.count(),
    prisma.mediaItem.aggregate({
      _sum: { durationSec: true, sizeBytes: true },
    }),
  ]);

  const [byCodec, byResolution, byLibrary, byGenre] = await Promise.all([
    prisma.mediaItem.groupBy({
      by: ["videoCodec"],
      _count: { _all: true },
    }),
    prisma.mediaItem.groupBy({
      by: ["height"],
      _count: { _all: true },
    }),
    prisma.mediaItem.groupBy({
      by: ["libraryId"],
      _count: { _all: true },
    }),
    prisma.mediaItem.groupBy({
      by: ["genre"],
      _count: { _all: true },
      where: { genre: { not: null } },
      orderBy: { _count: { genre: "desc" } },
    }),
  ]);

  const libraries = await prisma.library.findMany({
    where: { id: { in: byLibrary.map((b) => b.libraryId) } },
  });

  const mostWatchedRaw = await prisma.progress.groupBy({
    by: ["mediaItemId"],
    _count: { _all: true },
    orderBy: { _count: { mediaItemId: "desc" } },
    take: 5,
  });
  const mostWatchedItems = await prisma.mediaItem.findMany({
    where: { id: { in: mostWatchedRaw.map((m) => m.mediaItemId) } },
    select: { id: true, title: true },
  });

  res.json({
    totals: {
      items: itemCount,
      libraries: libraryCount,
      users: userCount,
      durationSec: aggregates._sum.durationSec ?? 0,
      sizeBytes: (aggregates._sum.sizeBytes ?? BigInt(0)).toString(),
    },
    byCodec: byCodec.map((c) => ({ codec: c.videoCodec ?? "unbekannt", count: c._count._all })),
    byResolution: byResolution
      .map((r) => ({ height: r.height, label: resolutionLabel(r.height), count: r._count._all }))
      .sort((a, b) => (b.height ?? 0) - (a.height ?? 0)),
    byLibrary: byLibrary.map((l) => ({
      libraryId: l.libraryId,
      name: libraries.find((lib) => lib.id === l.libraryId)?.name ?? "?",
      count: l._count._all,
    })),
    byGenre: byGenre.map((g) => ({ genre: g.genre as string, count: g._count._all })),
    mostWatched: mostWatchedRaw.map((m) => ({
      mediaItemId: m.mediaItemId,
      title: mostWatchedItems.find((i) => i.id === m.mediaItemId)?.title ?? "?",
      watchCount: m._count._all,
    })),
  });
}));

statsRouter.get("/libraries/:id", asyncHandler( async (req, res) => {
  const libraryId = req.params.id;
  const [itemCount, aggregates, recentlyAdded] = await Promise.all([
    prisma.mediaItem.count({ where: { libraryId } }),
    prisma.mediaItem.aggregate({
      where: { libraryId },
      _sum: { durationSec: true, sizeBytes: true },
      _avg: { durationSec: true },
    }),
    prisma.mediaItem.findMany({
      where: { libraryId },
      orderBy: { addedAt: "desc" },
      take: 5,
      select: { id: true, title: true, addedAt: true },
    }),
  ]);

  res.json({
    items: itemCount,
    durationSec: aggregates._sum.durationSec ?? 0,
    sizeBytes: (aggregates._sum.sizeBytes ?? BigInt(0)).toString(),
    avgDurationSec: aggregates._avg.durationSec ?? 0,
    recentlyAdded,
  });
}));

function resolutionLabel(height: number | null): string {
  if (!height) return "unbekannt";
  if (height >= 2160) return "4K";
  if (height >= 1080) return "1080p";
  if (height >= 720) return "720p";
  if (height >= 480) return "480p";
  return `${height}p`;
}
