import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";

/** Creates the settings singleton row if missing and returns it (full row). */
export function ensureSettings() {
  return prisma.settings.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton" },
  });
}

/**
 * Read-only singleton lookup with the caller's `select` list preserved.
 * Deliberately does NOT upsert: hot paths (webhooks per scan/playback event)
 * must not write on every call and tolerate a missing row via `??` defaults.
 */
export function readSettings<T extends Prisma.SettingsSelect>(select: T) {
  return prisma.settings.findUnique({ where: { id: "singleton" }, select });
}
