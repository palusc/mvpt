import { PrismaClient } from "@prisma/client";
import { resolveDatabaseUrl } from "./config.js";

resolveDatabaseUrl();

let prisma: PrismaClient;
try {
  prisma = new PrismaClient();
  // Enable SQLite WAL mode & memory tuning for fast concurrent reads/writes (streaming + scanning + live TV).
  void (async () => {
    try {
      await prisma.$queryRawUnsafe("PRAGMA journal_mode = WAL;");
      await prisma.$queryRawUnsafe("PRAGMA synchronous = NORMAL;");
      await prisma.$queryRawUnsafe("PRAGMA busy_timeout = 5000;");
      await prisma.$queryRawUnsafe("PRAGMA temp_store = MEMORY;");
      await prisma.$queryRawUnsafe("PRAGMA cache_size = -16000;");
    } catch {
      // Non-SQLite or fallback mode: ignore PRAGMA errors safely
    }
  })();
} catch (err) {
  console.warn("[movpot] Database client failed to initialize — using in-memory fallback", err);
  const noOp = {
    count: async () => 0,
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null,
    create: async (d?: { data?: Record<string, unknown> }) => d?.data ?? {},
    createMany: async () => ({ count: 0 }),
    update: async (d?: { data?: Record<string, unknown> }) => d?.data ?? {},
    upsert: async (d?: { create?: Record<string, unknown> }) => d?.create ?? {},
    delete: async () => ({}),
    deleteMany: async () => ({ count: 0 }),
    groupBy: async () => [],
  };
  prisma = new Proxy({} as PrismaClient, {
    get: (_target, prop) => (prop === "$disconnect" || prop === "$connect" ? async () => {} : noOp),
  });
}

export { prisma };
