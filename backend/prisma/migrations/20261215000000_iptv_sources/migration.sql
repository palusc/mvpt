-- IPTV / M3U import sources and their channels
CREATE TABLE "IptvSource" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "lastImport" DATETIME
);

CREATE UNIQUE INDEX "IptvSource_url_key" ON "IptvSource"("url");

CREATE TABLE "IptvChannel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "logoUrl" TEXT,
    "groupName" TEXT,
    "tvgId" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "IptvChannel_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "IptvSource" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "IptvChannel_sourceId_idx" ON "IptvChannel"("sourceId");
