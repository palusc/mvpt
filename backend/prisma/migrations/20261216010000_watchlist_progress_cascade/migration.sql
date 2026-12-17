-- RedefineTables: Progress/Watchlist (and WatchRoom, same RESTRICT problem
-- for MediaItem) were created with ON DELETE RESTRICT, so deleting a
-- MediaItem/User with dependent rows failed with P2003. Recreate them with
-- ON DELETE CASCADE, matching schema.prisma, preserving all data.
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;

DROP TABLE IF EXISTS "new_Progress";
CREATE TABLE "new_Progress" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "mediaItemId" TEXT NOT NULL,
    "positionSec" REAL NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Progress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Progress_mediaItemId_fkey" FOREIGN KEY ("mediaItemId") REFERENCES "MediaItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Progress" ("id", "mediaItemId", "positionSec", "updatedAt", "userId") SELECT "id", "mediaItemId", "positionSec", "updatedAt", "userId" FROM "Progress";
DROP TABLE "Progress";
ALTER TABLE "new_Progress" RENAME TO "Progress";
CREATE UNIQUE INDEX "Progress_userId_mediaItemId_key" ON "Progress"("userId", "mediaItemId");

DROP TABLE IF EXISTS "new_Watchlist";
CREATE TABLE "new_Watchlist" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "mediaItemId" TEXT NOT NULL,
    "addedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Watchlist_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Watchlist_mediaItemId_fkey" FOREIGN KEY ("mediaItemId") REFERENCES "MediaItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Watchlist" ("addedAt", "id", "mediaItemId", "userId") SELECT "addedAt", "id", "mediaItemId", "userId" FROM "Watchlist";
DROP TABLE "Watchlist";
ALTER TABLE "new_Watchlist" RENAME TO "Watchlist";
CREATE UNIQUE INDEX "Watchlist_userId_mediaItemId_key" ON "Watchlist"("userId", "mediaItemId");

DROP TABLE IF EXISTS "new_WatchRoom";
CREATE TABLE "new_WatchRoom" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "mediaItemId" TEXT NOT NULL,
    "hostUserId" TEXT NOT NULL,
    "positionSec" REAL NOT NULL DEFAULT 0,
    "isPlaying" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WatchRoom_mediaItemId_fkey" FOREIGN KEY ("mediaItemId") REFERENCES "MediaItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_WatchRoom" ("code", "createdAt", "hostUserId", "id", "isPlaying", "mediaItemId", "positionSec", "updatedAt") SELECT "code", "createdAt", "hostUserId", "id", "isPlaying", "mediaItemId", "positionSec", "updatedAt" FROM "WatchRoom";
DROP TABLE "WatchRoom";
ALTER TABLE "new_WatchRoom" RENAME TO "WatchRoom";
CREATE UNIQUE INDEX "WatchRoom_code_key" ON "WatchRoom"("code");

PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
