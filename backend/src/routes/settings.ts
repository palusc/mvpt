import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import { ensureSettings } from "../services/settings.js";
import { detectHwAccel } from "../services/transcode.js";
import { isValidWebhookUrl } from "../services/webhooks.js";

export const settingsRouter = Router();

export interface EnabledModules {
  movies: boolean;
  series: boolean;
  liveTv: boolean;
  playlists: boolean;
  youtube: boolean;
  watchParty: boolean;
  requests: boolean;
  surpriseMe: boolean;
  watchlist: boolean;
  history: boolean;
  mediathek: boolean;
  iptv: boolean;
  photos: boolean;
}

export const DEFAULT_ENABLED_MODULES: EnabledModules = {
  movies: true,
  series: true,
  liveTv: true,
  playlists: true,
  youtube: true,
  watchParty: true,
  requests: true,
  surpriseMe: true,
  watchlist: true,
  history: true,
  mediathek: true,
  iptv: true,
  photos: true,
};

function parseEnabledModules(raw: string | null | undefined): EnabledModules {
  if (!raw) return { ...DEFAULT_ENABLED_MODULES };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof EnabledModules, unknown>>;
    const out: EnabledModules = { ...DEFAULT_ENABLED_MODULES };
    for (const key of Object.keys(DEFAULT_ENABLED_MODULES) as (keyof EnabledModules)[]) {
      if (typeof parsed[key] === "boolean") {
        out[key] = parsed[key] as boolean;
      }
    }
    return out;
  } catch {
    return { ...DEFAULT_ENABLED_MODULES };
  }
}

export const getOrCreateSettings = ensureSettings;

// Never leak secrets (password hashes, MCP token, TMDB API key, webhook URL) to public/viewer clients.
export function publicSettings(s: Awaited<ReturnType<typeof getOrCreateSettings>>) {
  const { viewerPasswordHash, mcpToken, tmdbApiKey, webhookUrl, enabledModules, ...rest } = s;
  return {
    ...rest,
    allowRegistration: false,
    enabledModules: parseEnabledModules(enabledModules),
    familyPinSet: Boolean(process.env.FAMILY_PASSWORD?.trim() || viewerPasswordHash),
    mcpTokenSet: Boolean(mcpToken),
    tmdbApiKeySet: Boolean(tmdbApiKey),
    webhookUrlSet: Boolean(webhookUrl),
  };
}

settingsRouter.get("/", asyncHandler( async (_req, res) => {
  res.json(publicSettings(await getOrCreateSettings()));
}));

// Admin-only diagnostics + editable non-secret integration fields (e.g. webhook URL & detected GPU hardware)
settingsRouter.get("/admin-meta", requireAuth, requireAdmin, asyncHandler( async (_req, res) => {
  const s = await getOrCreateSettings();
  res.json({
    webhookUrl: s.webhookUrl ?? "",
    tmdbApiKeySet: Boolean(s.tmdbApiKey),
    hwAccelDetected: detectHwAccel(),
    familyPinSet: Boolean(process.env.FAMILY_PASSWORD?.trim() || s.viewerPasswordHash),
    familyPinEnvManaged: Boolean(process.env.FAMILY_PASSWORD?.trim()),
    adminPasswordEnvManaged: Boolean(process.env.ADMIN_PASSWORD?.trim()),
  });
}));

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UNSAFE_CSS_RE = /<\/style|<script|javascript:|expression\s*\(/i;

const enabledModulesSchema = z
  .object({
    movies: z.boolean().optional(),
    series: z.boolean().optional(),
    liveTv: z.boolean().optional(),
    playlists: z.boolean().optional(),
    youtube: z.boolean().optional(),
    watchParty: z.boolean().optional(),
    requests: z.boolean().optional(),
    surpriseMe: z.boolean().optional(),
    watchlist: z.boolean().optional(),
    history: z.boolean().optional(),
    mediathek: z.boolean().optional(),
    iptv: z.boolean().optional(),
    photos: z.boolean().optional(),
  })
  .optional();

const updateSchema = z.object({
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
  enabledModules: enabledModulesSchema,
  autoMetadata: z.boolean().optional(),
  tmdbApiKey: z.string().max(120).nullable().optional(),
  webhookUrl: z
    .string()
    .max(400)
    .nullable()
    .optional()
    .refine((v) => !v || isValidWebhookUrl(v), "Ungültige Webhook-URL (nur http/https erlaubt)."),
  allowRegistration: z.boolean().optional(),
});

settingsRouter.put("/", requireAuth, requireAdmin, asyncHandler( async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const existing = await getOrCreateSettings();
  const { tmdbApiKey, webhookUrl, enabledModules, ...rest } = parsed.data;
  const mergedModules = enabledModules
    ? { ...parseEnabledModules(existing.enabledModules), ...enabledModules }
    : undefined;

  const data = {
    ...rest,
    ...(mergedModules ? { enabledModules: JSON.stringify(mergedModules) } : {}),
    ...(tmdbApiKey !== undefined ? { tmdbApiKey: tmdbApiKey?.trim() || null } : {}),
    ...(webhookUrl !== undefined ? { webhookUrl: webhookUrl?.trim() || null } : {}),
  };
  const settings = await prisma.settings.update({ where: { id: "singleton" }, data });
  res.json(publicSettings(settings));
}));
