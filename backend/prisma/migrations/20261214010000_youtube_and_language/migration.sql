-- AlterTable
ALTER TABLE "Settings" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'de';
ALTER TABLE "Settings" ADD COLUMN "mcpToken" TEXT;

-- CreateTable
CREATE TABLE "YouTubeEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "youtubeId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "channelName" TEXT,
    "thumbnailUrl" TEXT,
    "category" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "YouTubeEntry_youtubeId_key" ON "YouTubeEntry"("youtubeId");
