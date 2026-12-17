#!/usr/bin/env node
// Console recovery for the movpot admin account (forgotten password / fresh start).
//
//   npm run admin-recover                            list admin accounts
//   npm run admin-recover -- --password NEW [NAME]   reset password (default: first admin)
//   npm run admin-recover -- --fresh                 wipe accounts + settings, setup screen returns
//
// Runs on the server itself, so no login is needed. Targets DATABASE_URL, else ./data/movpot.db.
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const args = process.argv.slice(2);
const flagValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const url = process.env.DATABASE_URL?.trim() || "file:./data/movpot.db";
const prisma = new PrismaClient({ datasources: { db: { url } } });

async function main() {
  const password = flagValue("--password");
  const username = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--password");

  if (args.includes("--fresh")) {
    // Delete children first — Progress/Watchlist/WatchRoom reference User
    // without ON DELETE CASCADE, so a bare user delete hits an FK constraint.
    const requests = await prisma.mediaRequest.deleteMany({});
    const progress = await prisma.progress.deleteMany({});
    const watchlist = await prisma.watchlist.deleteMany({});
    const rooms = await prisma.watchRoom.deleteMany({});
    const users = await prisma.user.deleteMany({});
    const settings = await prisma.settings.deleteMany({});
    console.log(
      `Wiped ${users.count} account(s), ${settings.count} settings row(s), ${requests.count} request(s), ` +
        `${progress.count} progress row(s), ${watchlist.count} watchlist row(s), ${rooms.count} room(s).`,
    );
    console.log("Restart the server — /admin shows the first-run setup again.");
    return;
  }

  if (!password) {
    const admins = await prisma.user.findMany({
      where: { isAdmin: true },
      select: { username: true, createdAt: true },
    });
    if (admins.length === 0) {
      console.log("No admin account exists. Open /admin to create one, or run with --fresh.");
      return;
    }
    console.log("Admin accounts:");
    for (const a of admins) console.log(`  ${a.username}  (created ${a.createdAt.toISOString().slice(0, 10)})`);
    console.log("\nReset: npm run admin-recover -- --password NEWPASSWORD [USERNAME]");
    return;
  }

  if (password.length < 8) {
    console.error("Password must be at least 8 characters (the login form enforces this too).");
    process.exitCode = 1;
    return;
  }

  const target = username
    ? await prisma.user.findUnique({ where: { username } })
    : await prisma.user.findFirst({ where: { isAdmin: true }, orderBy: { createdAt: "asc" } });

  if (!target) {
    console.error(`No account found${username ? ` for "${username}"` : " (run with --fresh to start over)"}.`);
    process.exitCode = 1;
    return;
  }

  await prisma.user.update({
    where: { id: target.id },
    data: { passwordHash: await bcrypt.hash(password, 12), isAdmin: true },
  });
  console.log(`Password for "${target.username}" reset. Log in at /admin.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
