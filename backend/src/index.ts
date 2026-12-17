import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import cors from "cors";
import express from "express";
import { APP_VERSION, AUTO_SCAN_MINUTES, CORS_ORIGINS, HOST, MEDIA_ROOT, PORT, ensureMediaRoot, parseTrustProxy } from "./config.js";
import { prisma } from "./db.js";
import { asyncHandler } from "./middleware/auth.js";
import { authRouter } from "./routes/auth.js";
import { channelsRouter } from "./routes/channels.js";
import { collectionsRouter } from "./routes/collections.js";
import { configRouter } from "./routes/configExport.js";
import { entertainRouter } from "./routes/entertain.js";
import { peopleRouter } from "./routes/people.js";
import { librariesRouter } from "./routes/libraries.js";
import { mcpRouter } from "./routes/mcp.js";
import { mediaRouter } from "./routes/media.js";
import { optimizerRouter } from "./routes/optimizer.js";
import { playlistsRouter } from "./routes/playlists.js";
import { profilesRouter } from "./routes/profiles.js";
import { requestsRouter } from "./routes/requests.js";
import { roomsRouter } from "./routes/rooms.js";
import { settingsRouter } from "./routes/settings.js";
import { statsRouter } from "./routes/stats.js";
import { usersRouter } from "./routes/users.js";
import { watchlistRouter } from "./routes/watchlist.js";
import { ratingsRouter } from "./routes/ratings.js";
import { youtubeRouter } from "./routes/youtube.js";
import { bootstrapFromEnv, ensureDefaultLibraries, isFfmpegAvailable, startAutoScanner } from "./services/bootstrap.js";
import { stopOptimizerOnShutdown } from "./services/optimizer.js";
import { seedDefaultIptv } from "./services/iptv.js";
import { seedDefaults } from "./services/seedChannels.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
ensureMediaRoot();

const app = express();
app.disable("x-powered-by");
app.set("etag", "strong");
app.set("trust proxy", parseTrustProxy());

// Lightweight built-in gzip for JSON API responses (> 1 KB) — skips video streams & uploads for zero overhead.
app.use((req, res, next) => {
  const accept = req.headers["accept-encoding"] ?? "";
  if (!accept.includes("gzip") || req.path.includes("/stream") || req.path.includes("/transcode") || req.path.includes("/upload")) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    const raw = Buffer.from(JSON.stringify(body));
    if (raw.length < 1024) {
      return origJson(body);
    }
    const compressed = gzipSync(raw, { level: 6 });
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("Content-Length", String(compressed.length));
    return res.send(compressed);
  }) as typeof res.json;
  next();
});

if (CORS_ORIGINS.size > 0) {
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        cb(null, CORS_ORIGINS.has(origin));
      },
    }),
  );
}

app.use(express.json({ limit: "2mb" }));

app.get("/api/health", asyncHandler( async (_req, res) => {
  try {
    await prisma.channel.count();
    res.json({ status: "ok", version: APP_VERSION, ffmpeg: isFfmpegAvailable(), mediaRoot: MEDIA_ROOT });
  } catch {
    res.status(503).json({ status: "degraded", ffmpeg: isFfmpegAvailable(), mediaRoot: MEDIA_ROOT });
  }
}));

app.use("/api/auth", authRouter);
app.use("/api/profiles", profilesRouter);
app.use("/api/libraries", librariesRouter);
app.use("/api/media", mediaRouter);
app.use("/api/stats", statsRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/config", configRouter);
app.use("/api/users", usersRouter);
app.use("/api/watchlist", watchlistRouter);
app.use("/api/ratings", ratingsRouter);
app.use("/api/rooms", roomsRouter);
app.use("/api/collections", collectionsRouter);
app.use("/api/channels", channelsRouter);
app.use("/api/playlists", playlistsRouter);
app.use("/api/youtube", youtubeRouter);
app.use("/api/requests", requestsRouter);
app.use("/api/mcp", mcpRouter);
app.use("/api/optimizer", optimizerRouter);
app.use("/api/entertain", entertainRouter);
app.use("/api/people", peopleRouter);
app.all("/api/*", (_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Serve the built movpot (frontend/) and management (admin/) SPAs from this
// same process/origin, so any deployment (Docker, LAN, reverse proxy) needs
// only one port and one origin: `/` for viewers, `/admin` for management.
const frontendDist = path.resolve(__dirname, "../../frontend/dist");
const adminDist = path.resolve(__dirname, "../../admin/dist");

if (existsSync(adminDist)) {
  app.use("/admin/assets", express.static(path.join(adminDist, "assets"), { immutable: true, maxAge: "1y" }));
  app.use("/admin/assets", (_req, res) => res.status(404).end());
  app.use("/admin", express.static(adminDist, { redirect: false, index: false }));
  app.get(["/admin", "/admin/*"], (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.sendFile(path.join(adminDist, "index.html"));
  });
}

if (existsSync(frontendDist)) {
  app.use("/assets", express.static(path.join(frontendDist, "assets"), { immutable: true, maxAge: "1y" }));
  app.use("/assets", (_req, res) => res.status(404).end());
  app.get(["/sw.js", "/registerSW.js"], (_req, res, next) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    next();
  });
  app.use(express.static(frontendDist, { redirect: false, index: false }));
  app.get("*", (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[movpot] Unhandled request error:", err);
  if (res.headersSent) return;
  res.status(500).json({ error: "Internal server error" });
});

const ready = Promise.all([
  seedDefaults()
    .catch((err) => console.error("Failed to seed defaults:", err))
    .then(() => ensureDefaultLibraries())
    .catch((err) => console.error("Failed to create default libraries:", err)),
  bootstrapFromEnv().catch((err) => console.error("Failed to run env bootstrap:", err)),
]);
void seedDefaultIptv().catch(() => {});
// No internet at first start (NAS booting before the router)? Try once more later.
setTimeout(() => void seedDefaultIptv().catch(() => {}), 10 * 60_000).unref();

// ponytail: a single unhandled rejection (e.g. Prisma FK error in a route
// without try/catch) must never take the whole server down — log and keep
// serving. Caught the watchlist P2003 crash on 2026-12-15 this way.
process.on("unhandledRejection", (reason) => {
  console.error("[movpot] Unhandled rejection (server stays up):", reason);
});
process.on("uncaughtException", (err) => {
  // State may be corrupt after an uncaught exception — log and exit so a
  // supervisor/restart brings up a clean process instead of serving garbage.
  console.error("[movpot] Uncaught exception (exiting):", err);
  setTimeout(() => process.exit(1), 100).unref();
});

if (!process.env.VERCEL) {
  ready.finally(() => {
    const server = app.listen(PORT, HOST, () => {
      console.log(`movpot listening on http://${HOST}:${PORT}`);
      console.log(`  Viewer:     http://localhost:${PORT}/`);
      console.log(`  Management: http://localhost:${PORT}/admin`);
    });
    // Safari/iOS reuses idle keep-alive sockets for far longer than Node's 5s
    // default, then hits a socket the server already closed -> "Safari kann die
    // Seite nicht öffnen … Server hat die Verbindung unerwartet beendet".
    // Hold idle sockets past any realistic browser gap; headers must outlast it.
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;

    const scanTimer = startAutoScanner(AUTO_SCAN_MINUTES);

    const shutdown = (signal: string) => {
      console.log(`[movpot] Received ${signal}, shutting down cleanly…`);
      if (scanTimer) clearInterval(scanTimer);
      stopOptimizerOnShutdown();
      server.close(() => {
        prisma.$disconnect().finally(() => process.exit(0));
      });
      setTimeout(() => process.exit(1), 5000).unref();
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  });
}

export default app;
