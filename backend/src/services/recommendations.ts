import { prisma } from "../db.js";

/** A title counts as "watched" once a user got meaningfully into it — not just clicked play. */
function isWatched(positionSec: number, durationSec: number | null): boolean {
  if (positionSec > 60) return true;
  if (durationSec) return positionSec > durationSec * 0.6;
  return false;
}

async function watchedItemIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.progress.findMany({
    where: { userId },
    select: { mediaItemId: true, positionSec: true, mediaItem: { select: { durationSec: true } } },
  });
  return new Set(rows.filter((r) => isWatched(r.positionSec, r.mediaItem.durationSec)).map((r) => r.mediaItemId));
}

/**
 * Item-based collaborative filtering ("Nutzer, die X gesehen haben, sahen auch Y"),
 * computed on the fly from the Progress table — no separate training step or ML
 * dependency, which fits a small self-hosted install.
 */
export async function collaborativeRecommendations(
  userId: string,
  limit = 20,
): Promise<{ id: string; score: number }[]> {
  const myWatched = await watchedItemIds(userId);
  if (myWatched.size === 0) return [];

  const overlappingProgress = await prisma.progress.findMany({
    where: { mediaItemId: { in: [...myWatched] }, userId: { not: userId } },
    select: { userId: true, positionSec: true, mediaItem: { select: { durationSec: true } } },
  });
  const peerIds = new Set(
    overlappingProgress.filter((r) => isWatched(r.positionSec, r.mediaItem.durationSec)).map((r) => r.userId),
  );
  if (peerIds.size === 0) return [];

  const peerProgress = await prisma.progress.findMany({
    where: { userId: { in: [...peerIds] } },
    select: { mediaItemId: true, positionSec: true, mediaItem: { select: { durationSec: true } } },
  });

  const counts = new Map<string, number>();
  for (const row of peerProgress) {
    if (myWatched.has(row.mediaItemId)) continue;
    if (!isWatched(row.positionSec, row.mediaItem.durationSec)) continue;
    counts.set(row.mediaItemId, (counts.get(row.mediaItemId) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, score]) => ({ id, score }));
}

/** "Andere Nutzer, die diesen Titel gesehen haben, sahen auch…" for a single item's page. */
export async function similarToItem(mediaItemId: string, limit = 12): Promise<string[]> {
  const item = await prisma.mediaItem.findUnique({ where: { id: mediaItemId } });
  if (!item) return [];

  const results = new Map<string, number>();

  if (item.collectionId) {
    const siblings = await prisma.mediaItem.findMany({
      where: { collectionId: item.collectionId, id: { not: item.id } },
      select: { id: true },
    });
    for (const s of siblings) results.set(s.id, (results.get(s.id) ?? 0) + 100);
  }

  const viewers = await prisma.progress.findMany({
    where: { mediaItemId: item.id },
    select: { userId: true, positionSec: true },
  });
  const watchedByIds = viewers.filter((v) => isWatched(v.positionSec, item.durationSec)).map((v) => v.userId);
  if (watchedByIds.length > 0) {
    const coWatched = await prisma.progress.findMany({
      where: { userId: { in: watchedByIds }, mediaItemId: { not: item.id } },
      select: { mediaItemId: true, positionSec: true, mediaItem: { select: { durationSec: true } } },
    });
    for (const row of coWatched) {
      if (!isWatched(row.positionSec, row.mediaItem.durationSec)) continue;
      results.set(row.mediaItemId, (results.get(row.mediaItemId) ?? 0) + 5);
    }
  }

  if (item.genre) {
    const sameGenre = await prisma.mediaItem.findMany({
      where: { genre: item.genre, id: { not: item.id } },
      select: { id: true },
      take: 20,
    });
    for (const g of sameGenre) results.set(g.id, (results.get(g.id) ?? 0) + 1);
  }

  return [...results.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}
