import { Router } from "express";
import { z } from "zod";
import { resolveConfinedMediaPath } from "../config.js";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import { getOrCreateSettings } from "./settings.js";

export const configRouter = Router();
configRouter.use(requireAuth, requireAdmin);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const mvptChannelSchema = z.object({
  slug: z.string().min(1).max(80).regex(/^[a-z0-9-]+$/).optional(),
  name: z.string().min(1).max(60),
  description: z.string().max(300).nullable().optional(),
  color: z.string().regex(HEX_COLOR_RE).default("#7c9bff"),
  kind: z.enum(["MIXED", "MOVIES", "SERIES", "GENRE", "SEASONAL"]),
  genres: z.string().max(200).nullable().optional(),
  seasonId: z.string().max(60).nullable().optional(),
  order: z.number().int().default(0),
});

const mvptPlaylistSchema = z.object({
  slug: z.string().min(1).max(80).regex(/^[a-z0-9-]+$/).optional(),
  name: z.string().min(1).max(60),
  description: z.string().max(300).nullable().optional(),
  color: z.string().regex(HEX_COLOR_RE).default("#7c9bff"),
  terms: z.string().min(1).max(300),
  order: z.number().int().default(0),
});

const mvptLibrarySchema = z.object({
  name: z.string().min(1).max(80),
  path: z.string().min(1).max(500),
  type: z.enum(["MOVIES", "SHOWS", "PHOTOS"]),
});

const UNSAFE_CSS_RE = /<\/style|<script|javascript:|expression\s*\(/i;

const mvptConfigSchema = z.object({
  format: z.literal("movpot-config"),
  version: z.literal(1),
  exportedAt: z.string().optional(),
  settings: z
    .object({
      siteName: z.string().min(1).max(60).optional(),
      accentColor: z.string().regex(HEX_COLOR_RE).optional(),
      themePreset: z
        .string()
        .min(1)
        .max(32)
        .regex(/^[a-z0-9-]+$/)
        .optional(),
      bgColor: z.string().regex(HEX_COLOR_RE).optional(),
      surfaceColor: z.string().regex(HEX_COLOR_RE).optional(),
      borderRadius: z.number().int().min(0).max(24).optional(),
      customCss: z
        .string()
        .max(50000)
        .refine((val) => !UNSAFE_CSS_RE.test(val), "Custom CSS enthält nicht erlaubte Ausdrücke.")
        .optional(),
      language: z.enum(["de", "en", "fr", "es", "ru", "pt", "it"]).optional(),
      hwAccel: z.enum(["auto", "none", "vaapi", "nvenc", "qsv", "videotoolbox"]).optional(),
      defaultQuality: z.enum(["original", "1080p", "720p", "480p", "360p"]).optional(),
      autoMetadata: z.boolean().optional(),
      allowRegistration: z.boolean().optional(),
      tmdbApiKey: z.string().max(120).nullable().optional(),
      webhookUrl: z.string().max(500).nullable().optional(),
    })
    .optional(),
  libraries: z.array(mvptLibrarySchema).max(100).optional(),
  channels: z.array(mvptChannelSchema).max(200).optional(),
  playlists: z.array(mvptPlaylistSchema).max(200).optional(),
  youtubeEntries: z
    .array(
      z.object({
        kind: z.enum(["VIDEO", "PLAYLIST"]),
        youtubeId: z.string().min(10).max(64).regex(/^[A-Za-z0-9_-]+$/),
        title: z.string().min(1).max(160),
        channelName: z.string().max(120).nullable().optional(),
        thumbnailUrl: z.string().max(400).nullable().optional(),
        category: z.string().max(60).nullable().optional(),
      }),
    )
    .max(500)
    .optional(),
  collections: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
      }),
    )
    .max(500)
    .optional(),
});

const importRequestSchema = z.object({
  mode: z.enum(["merge", "replace"]).default("merge"),
  config: mvptConfigSchema,
});

function slugify(name: string, fallback: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback
  );
}

/**
 * Exports all non-sensitive instance configuration (branding settings, libraries,
 * live TV channels, and playlists) as a portable `.mvpt` file. Password hashes,
 * PINs and the MCP token are never exported. API keys (TMDB, webhook) are only included on request (?keys=1).
 */
configRouter.get("/export", asyncHandler( async (req, res) => {
  const includeKeys = req.query.keys === "1";
  const [settings, libraries, channels, playlists, youtubeEntries, collections] = await Promise.all([
    getOrCreateSettings(),
    prisma.library.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.channel.findMany({ orderBy: { order: "asc" } }),
    prisma.playlist.findMany({ orderBy: { order: "asc" } }),
    prisma.youTubeEntry.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.collection.findMany({ orderBy: { name: "asc" } }),
  ]);

  const payload = {
    format: "movpot-config" as const,
    version: 1 as const,
    exportedAt: new Date().toISOString(),
    settings: {
      siteName: settings.siteName,
      accentColor: settings.accentColor,
      themePreset: settings.themePreset,
      bgColor: settings.bgColor,
      surfaceColor: settings.surfaceColor,
      borderRadius: settings.borderRadius,
      customCss: settings.customCss,
      language: settings.language,
      hwAccel: settings.hwAccel,
      defaultQuality: settings.defaultQuality,
      autoMetadata: settings.autoMetadata,
      allowRegistration: settings.allowRegistration,
      ...(includeKeys ? { tmdbApiKey: settings.tmdbApiKey ?? null, webhookUrl: settings.webhookUrl ?? null } : {}),
    },
    libraries: libraries.map((l) => ({
      name: l.name,
      path: l.path,
      type: l.type === "MOVIES" || l.type === "SHOWS" || l.type === "PHOTOS" ? l.type : "MOVIES",
    })),
    channels: channels.map((c) => ({
      slug: c.slug,
      name: c.name,
      description: c.description,
      color: c.color,
      kind: c.kind,
      genres: c.genres,
      seasonId: c.seasonId,
      order: c.order,
    })),
    playlists: playlists.map((p) => ({
      slug: p.slug,
      name: p.name,
      description: p.description,
      color: p.color,
      terms: p.terms,
      order: p.order,
    })),
    youtubeEntries: youtubeEntries.map((y) => ({
      kind: y.kind === "PLAYLIST" ? "PLAYLIST" : "VIDEO",
      youtubeId: y.youtubeId,
      title: y.title,
      channelName: y.channelName,
      thumbnailUrl: y.thumbnailUrl,
      category: y.category,
    })),
    collections: collections.map((c) => ({ name: c.name })),
  };

  const safeName = slugify(settings.siteName || "movpot", "movpot");
  const now = new Date();
  const datePart = now.toISOString().slice(0, 10);
  const timePart = now.toISOString().slice(11, 19).replace(/:/g, "-");
  const filename = `${safeName}-${datePart}_${timePart}.mvpt`;

  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(JSON.stringify(payload, null, 2));
}));

/**
 * Imports a `.mvpt` configuration file. Validates schema strictly, confines any
 * imported library paths within MEDIA_ROOT when configured, and never modifies
 * admin accounts or password hashes.
 */
configRouter.post("/import", asyncHandler( async (req, res) => {
  const parsed = importRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Ungültige .mvpt-Datei", details: parsed.error.flatten() });
  }

  const { mode, config } = parsed.data;
  let settingsUpdated = false;
  let librariesImported = 0;
  let librariesSkipped = 0;
  let channelsImported = 0;
  let playlistsImported = 0;
  let youtubeImported = 0;

  const validLibraries: { name: string; path: string; type: "MOVIES" | "SHOWS" | "PHOTOS" }[] = [];
  for (const lib of config.libraries ?? []) {
    try {
      const resolvedPath = resolveConfinedMediaPath(lib.path);
      validLibraries.push({ name: lib.name, path: resolvedPath, type: lib.type });
    } catch {
      librariesSkipped++;
    }
  }

  await prisma.$transaction(async (tx) => {
    if (config.settings) {
      const updates: {
        siteName?: string;
        accentColor?: string;
        themePreset?: string;
        bgColor?: string;
        surfaceColor?: string;
        borderRadius?: number;
        customCss?: string;
        language?: string;
        hwAccel?: string;
        defaultQuality?: string;
        autoMetadata?: boolean;
        allowRegistration?: boolean;
        tmdbApiKey?: string | null;
        webhookUrl?: string | null;
      } = {};
      if (config.settings.siteName) updates.siteName = config.settings.siteName;
      if (config.settings.accentColor) updates.accentColor = config.settings.accentColor;
      if (config.settings.themePreset) updates.themePreset = config.settings.themePreset;
      if (config.settings.bgColor) updates.bgColor = config.settings.bgColor;
      if (config.settings.surfaceColor) updates.surfaceColor = config.settings.surfaceColor;
      if (typeof config.settings.borderRadius === "number") updates.borderRadius = config.settings.borderRadius;
      if (typeof config.settings.customCss === "string") updates.customCss = config.settings.customCss;
      if (config.settings.language) updates.language = config.settings.language;
      if (config.settings.hwAccel) updates.hwAccel = config.settings.hwAccel;
      if (config.settings.defaultQuality) updates.defaultQuality = config.settings.defaultQuality;
      if (typeof config.settings.autoMetadata === "boolean") updates.autoMetadata = config.settings.autoMetadata;
      if (typeof config.settings.allowRegistration === "boolean") {
        updates.allowRegistration = config.settings.allowRegistration;
      }
      if (config.settings.tmdbApiKey) updates.tmdbApiKey = config.settings.tmdbApiKey.trim();
      if (config.settings.webhookUrl) updates.webhookUrl = config.settings.webhookUrl.trim();
      if (Object.keys(updates).length > 0) {
        await tx.settings.upsert({
          where: { id: "singleton" },
          update: updates,
          create: { id: "singleton", ...updates },
        });
        settingsUpdated = true;
      }
    }

    for (const lib of validLibraries) {
      await tx.library.upsert({
        where: { path: lib.path },
        update: { name: lib.name, type: lib.type },
        create: lib,
      });
      librariesImported++;
    }

    if (mode === "replace") {
      await tx.channel.deleteMany();
      await tx.playlist.deleteMany();
      if (config.youtubeEntries) {
        await tx.youTubeEntry.deleteMany();
      }
    }

    for (const ch of config.channels ?? []) {
      const slug = ch.slug || slugify(ch.name, "channel");
      await tx.channel.upsert({
        where: { slug },
        update: {
          name: ch.name,
          description: ch.description ?? null,
          color: ch.color,
          kind: ch.kind,
          genres: ch.genres ?? null,
          seasonId: ch.seasonId ?? null,
          order: ch.order,
        },
        create: {
          slug,
          name: ch.name,
          description: ch.description ?? null,
          color: ch.color,
          kind: ch.kind,
          genres: ch.genres ?? null,
          seasonId: ch.seasonId ?? null,
          order: ch.order,
        },
      });
      channelsImported++;
    }

    for (const pl of config.playlists ?? []) {
      const slug = pl.slug || slugify(pl.name, "playlist");
      await tx.playlist.upsert({
        where: { slug },
        update: {
          name: pl.name,
          description: pl.description ?? null,
          color: pl.color,
          terms: pl.terms,
          order: pl.order,
        },
        create: {
          slug,
          name: pl.name,
          description: pl.description ?? null,
          color: pl.color,
          terms: pl.terms,
          order: pl.order,
        },
      });
      playlistsImported++;
    }

    for (const yt of config.youtubeEntries ?? []) {
      await tx.youTubeEntry.upsert({
        where: { youtubeId: yt.youtubeId },
        update: {
          kind: yt.kind,
          title: yt.title,
          channelName: yt.channelName ?? null,
          thumbnailUrl: yt.thumbnailUrl ?? null,
          category: yt.category ?? null,
        },
        create: {
          kind: yt.kind,
          youtubeId: yt.youtubeId,
          title: yt.title,
          channelName: yt.channelName ?? null,
          thumbnailUrl: yt.thumbnailUrl ?? null,
          category: yt.category ?? null,
        },
      });
      youtubeImported++;
    }

    for (const col of config.collections ?? []) {
      await tx.collection.upsert({
        where: { name: col.name },
        update: {},
        create: { name: col.name },
      });
    }
  });

  res.json({
    settingsUpdated,
    librariesImported,
    librariesSkipped,
    channelsImported,
    playlistsImported,
    youtubeImported,
  });
}));
