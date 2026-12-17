-- AlterTable MediaItem: add rich metadata, artwork & TV episode fields
ALTER TABLE "MediaItem" ADD COLUMN "posterUrl" TEXT;
ALTER TABLE "MediaItem" ADD COLUMN "backdropUrl" TEXT;
ALTER TABLE "MediaItem" ADD COLUMN "year" INTEGER;
ALTER TABLE "MediaItem" ADD COLUMN "rating" REAL;
ALTER TABLE "MediaItem" ADD COLUMN "showName" TEXT;
ALTER TABLE "MediaItem" ADD COLUMN "seasonNumber" INTEGER;
ALTER TABLE "MediaItem" ADD COLUMN "episodeNumber" INTEGER;

-- AlterTable Settings: add hardware transcoding, automatic metadata scraper & webhooks
ALTER TABLE "Settings" ADD COLUMN "hwAccel" TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE "Settings" ADD COLUMN "autoMetadata" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Settings" ADD COLUMN "tmdbApiKey" TEXT;
ALTER TABLE "Settings" ADD COLUMN "webhookUrl" TEXT;
