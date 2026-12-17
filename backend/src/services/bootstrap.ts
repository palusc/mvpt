import { spawnSync } from "node:child_process";
import bcrypt from "bcryptjs";
import { prisma } from "../db.js";
import { scanLibrary } from "./scanner.js";
import { ensureSettings } from "./settings.js";

let ffmpegAvailableCache: boolean | null = null;

export function isFfmpegAvailable(): boolean {
  if (ffmpegAvailableCache !== null) return ffmpegAvailableCache;
  try {
    const res = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
    ffmpegAvailableCache = res.status === 0;
  } catch {
    ffmpegAvailableCache = false;
  }
  return ffmpegAvailableCache;
}

/**
 * Optional env-driven bootstrapping for headless Docker / home-server installs.
 * Only applies when no admin account or Family-PIN exists yet, so subsequent
 * container restarts never overwrite choices made in the Admin UI.
 */
export async function bootstrapFromEnv(): Promise<void> {
  const adminPassword = process.env.ADMIN_PASSWORD?.trim();
  if (adminPassword && adminPassword.length >= 8) {
    const adminCount = await prisma.user.count({ where: { isAdmin: true } });
    if (adminCount === 0) {
      const passwordHash = await bcrypt.hash(adminPassword, 12);
      await prisma.user.upsert({
        where: { username: "admin" },
        update: { passwordHash, isAdmin: true },
        create: { username: "admin", passwordHash, isAdmin: true },
      });
      console.log("[movpot] Initial admin password configured from environment.");
    }
  }

  const settings = await ensureSettings();

  const familyPassword = process.env.FAMILY_PASSWORD?.trim();
  if (familyPassword && familyPassword.length >= 4 && !settings.viewerPasswordHash) {
    const hash = await bcrypt.hash(familyPassword, 12);
    await prisma.settings.update({
      where: { id: "singleton" },
      data: { viewerPasswordHash: hash, allowRegistration: false },
    });
    console.log("[movpot] Initial Family-PIN configured from environment.");
  }

  const siteName = process.env.SITE_NAME?.trim();
  if (siteName && settings.siteName === "movpot") {
    await prisma.settings.update({
      where: { id: "singleton" },
      data: { siteName: siteName.slice(0, 60) },
    });
  }
}

export function startAutoScanner(intervalMinutes: number): NodeJS.Timeout | null {
  if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return null;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const libraries = await prisma.library.findMany();
      for (const lib of libraries) {
        try {
          await scanLibrary(lib.id);
        } catch (err) {
          console.error(`[movpot] Auto-scan failed for library "${lib.name}":`, err);
        }
      }
    } finally {
      running = false;
    }
  }, intervalMinutes * 60_000);
  timer.unref();
  console.log(`[movpot] Automatic library scanning enabled every ${intervalMinutes} minute(s).`);
  return timer;
}
