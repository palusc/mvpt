import crypto from "node:crypto";
import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import { scanLibrary } from "../services/scanner.js";
import { getOrCreateSettings, publicSettings } from "./settings.js";
import { parseYouTubeInput } from "./youtube.js";

export const mcpRouter = Router();

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UNSAFE_CSS_RE = /<\/style|<script|javascript:|expression\s*\(/i;

function slugify(name: string, fallback: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback
  );
}

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Authenticates MCP requests via either:
 *  - Dedicated MCP Bearer token (`Authorization: Bearer mvpt_mcp_...`), OR
 *  - An authenticated Admin JWT (so the built-in Admin MCP Inspector works seamlessly).
 */
const requireMcpAuth = asyncHandler(async function requireMcpAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.header("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) {
    return res.status(401).json({
      jsonrpc: "2.0",
      id: req.body?.id ?? null,
      error: { code: -32001, message: "Missing Authorization: Bearer <mcp-token> header." },
    });
  }

  // 1. Check dedicated MCP token stored in Settings
  const settings = await prisma.settings.findUnique({ where: { id: "singleton" }, select: { mcpToken: true } });
  if (settings?.mcpToken && timingSafeCompare(token, settings.mcpToken)) {
    return next();
  }

  // 2. Fall back to Admin JWT auth (for Admin UI MCP test bench)
  return requireAuth(req, res, () => requireAdmin(req, res, next));
});

// ---------------------------------------------------------------------------
// Admin management endpoints for generating / viewing / revoking the MCP token
// ---------------------------------------------------------------------------
mcpRouter.get("/token", requireAuth, requireAdmin, asyncHandler( async (_req, res) => {
  const settings = await getOrCreateSettings();
  res.json({ token: settings.mcpToken, enabled: Boolean(settings.mcpToken) });
}));

mcpRouter.post("/token/rotate", requireAuth, requireAdmin, asyncHandler( async (_req, res) => {
  const token = `mvpt_mcp_${crypto.randomBytes(24).toString("hex")}`;
  await prisma.settings.upsert({
    where: { id: "singleton" },
    update: { mcpToken: token },
    create: { id: "singleton", mcpToken: token },
  });
  res.json({ token, enabled: true });
}));

mcpRouter.delete("/token", requireAuth, requireAdmin, asyncHandler( async (_req, res) => {
  await prisma.settings.upsert({
    where: { id: "singleton" },
    update: { mcpToken: null },
    create: { id: "singleton", mcpToken: null },
  });
  res.json({ token: null, enabled: false });
}));

// ---------------------------------------------------------------------------
// MCP Server Tool, Resource, and Prompt Definitions
// ---------------------------------------------------------------------------
const MCP_TOOLS = [
  {
    name: "get_overview",
    description: "Get a complete overview of this movpot instance (site name, language, theme, library/media/channel/playlist/YouTube counts).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "search_media",
    description: "Search and filter movies and series in movpot by title, genre, or overview.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional search keyword" },
        genre: { type: "string", description: "Optional genre filter" },
        limit: { type: "integer", description: "Max results (1-50, default 20)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_libraries",
    description: "List all configured media libraries with their paths, types, and item counts.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "scan_library",
    description: "Scan a library folder for new video files.",
    inputSchema: {
      type: "object",
      properties: {
        libraryId: { type: "string", description: "ID of the library to scan" },
      },
      required: ["libraryId"],
      additionalProperties: false,
    },
  },
  {
    name: "list_channels",
    description: "List all Live TV channels configured in movpot.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "create_channel",
    description: "Create a new pseudo-live TV channel in movpot.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Channel display name" },
        description: { type: "string", description: "Short description" },
        color: { type: "string", description: "Hex color like #7c9bff" },
        kind: { type: "string", enum: ["MIXED", "MOVIES", "SERIES", "GENRE", "SEASONAL"] },
        genres: { type: "string", description: "Comma-separated genres/keywords (for GENRE/MOVIES/SERIES)" },
        seasonId: { type: "string", enum: ["spring", "summer", "autumn", "winter"], description: "Optional season" },
      },
      required: ["name", "kind"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_channel",
    description: "Delete a Live TV channel by ID.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_playlists",
    description: "List all curated Playlists configured in movpot.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "create_playlist",
    description: "Create a new curated Playlist shelf matched by genres or keywords.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Playlist name" },
        description: { type: "string", description: "Short description" },
        color: { type: "string", description: "Hex color like #7c9bff" },
        terms: { type: "string", description: "Comma-separated genres or keywords" },
      },
      required: ["name", "terms"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_playlist",
    description: "Delete a Playlist by ID.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_youtube",
    description: "List all embedded YouTube videos and playlists stored in movpot.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "add_youtube",
    description: "Embed a YouTube video or playlist URL/ID into movpot's privacy & adblock player.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "YouTube video or playlist URL or ID" },
        mode: { type: "string", enum: ["auto", "video", "playlist"] },
        title: { type: "string", description: "Optional custom title" },
        category: { type: "string", description: "Optional tag/category" },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_youtube",
    description: "Delete an embedded YouTube video or playlist by ID.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "update_appearance",
    description:
      "Update movpot branding, language (de/en/fr/es/ru/pt/it), theme preset, colors, borderRadius, or Custom CSS (applies to both Viewer and Admin).",
    inputSchema: {
      type: "object",
      properties: {
        siteName: { type: "string" },
        language: { type: "string", enum: ["de", "en", "fr", "es", "ru", "pt", "it"] },
        themePreset: { type: "string", enum: ["cinema", "midnight", "obsidian", "emerald", "crimson", "minimal", "custom"] },
        bgColor: { type: "string", description: "Hex color #rrggbb" },
        surfaceColor: { type: "string", description: "Hex color #rrggbb" },
        accentColor: { type: "string", description: "Hex color #rrggbb" },
        borderRadius: { type: "integer", description: "0 to 24 pixels" },
        customCss: { type: "string", description: "Custom CSS rules" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "export_mvpt_config",
    description: "Export the full portable .mvpt JSON configuration (excluding passwords/secrets).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const MCP_RESOURCES = [
  {
    uri: "movpot://overview",
    name: "movpot Instance Overview",
    description: "Live statistics, libraries, channels, playlists, and YouTube count.",
    mimeType: "application/json",
  },
  {
    uri: "movpot://theme",
    name: "movpot Theme & Custom CSS",
    description: "Current appearance variables and Custom CSS.",
    mimeType: "application/json",
  },
  {
    uri: "movpot://config.mvpt",
    name: "movpot Portable Config (.mvpt)",
    description: "Complete portable configuration snapshot without credentials.",
    mimeType: "application/json",
  },
];

const MCP_PROMPTS = [
  {
    name: "setup_movpot",
    description: "Guide the user step-by-step to set up libraries, channels, playlists, and theme in movpot.",
    arguments: [{ name: "language", description: "Preferred language (de/en/fr/es/ru/pt/it)", required: false }],
  },
  {
    name: "design_custom_theme",
    description: "Design a cohesive dark theme and Custom CSS for movpot and apply it with update_appearance.",
    arguments: [{ name: "vibe", description: "Desired aesthetic (e.g. Cyberpunk, Warm Cinema, Nordic)", required: true }],
  },
  {
    name: "organize_channels_and_playlists",
    description: "Inspect the user's media library and create tailored Live TV channels and Playlists.",
    arguments: [],
  },
  {
    name: "recommend_something_to_watch",
    description: "Search the user's movpot library and YouTube collection to recommend what to watch tonight.",
    arguments: [{ name: "mood", description: "Desired mood or genre", required: false }],
  },
];

async function executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "get_overview": {
      const [settings, libraries, mediaCount, channels, playlists, youtubeCount] = await Promise.all([
        getOrCreateSettings(),
        prisma.library.findMany({ include: { _count: { select: { items: true } } } }),
        prisma.mediaItem.count(),
        prisma.channel.count(),
        prisma.playlist.count(),
        prisma.youTubeEntry.count(),
      ]);
      return {
        siteName: settings.siteName,
        language: settings.language,
        theme: {
          preset: settings.themePreset,
          bgColor: settings.bgColor,
          surfaceColor: settings.surfaceColor,
          accentColor: settings.accentColor,
          borderRadius: settings.borderRadius,
          hasCustomCss: Boolean(settings.customCss.trim()),
        },
        counts: {
          libraries: libraries.length,
          mediaItems: mediaCount,
          channels,
          playlists,
          youtubeEntries: youtubeCount,
        },
        libraries: libraries.map((l) => ({ id: l.id, name: l.name, type: l.type, items: l._count.items })),
      };
    }

    case "search_media": {
      const query = typeof args.query === "string" ? args.query.trim() : "";
      const genre = typeof args.genre === "string" ? args.genre.trim() : "";
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
      const items = await prisma.mediaItem.findMany({
        where: {
          ...(query ? { OR: [{ title: { contains: query } }, { overview: { contains: query } }] } : {}),
          ...(genre ? { genre: { contains: genre } } : {}),
        },
        take: limit,
        orderBy: { addedAt: "desc" },
        select: { id: true, title: true, genre: true, durationSec: true, overview: true, libraryId: true },
      });
      return { count: items.length, items };
    }

    case "list_libraries": {
      return prisma.library.findMany({ include: { _count: { select: { items: true } } } });
    }

    case "scan_library": {
      const libraryId = z.string().min(1).parse(args.libraryId);
      return scanLibrary(libraryId);
    }

    case "list_channels": {
      return prisma.channel.findMany({ orderBy: { order: "asc" } });
    }

    case "create_channel": {
      const data = z
        .object({
          name: z.string().min(1).max(60),
          description: z.string().max(300).optional(),
          color: z.string().regex(HEX_COLOR_RE).default("#7c9bff"),
          kind: z.enum(["MIXED", "MOVIES", "SERIES", "GENRE", "SEASONAL"]),
          genres: z.string().max(200).optional(),
          seasonId: z.enum(["spring", "summer", "autumn", "winter"]).optional(),
        })
        .parse(args);
      const baseSlug = slugify(data.name, "channel");
      const existing = await prisma.channel.findUnique({ where: { slug: baseSlug } });
      const slug = existing ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;
      return prisma.channel.create({
        data: {
          slug,
          name: data.name,
          description: data.description ?? null,
          color: data.color,
          kind: data.kind,
          genres: data.genres ?? null,
          seasonId: data.seasonId ?? null,
        },
      });
    }

    case "delete_channel": {
      const id = z.string().min(1).parse(args.id);
      await prisma.channel.delete({ where: { id } });
      return { deleted: id };
    }

    case "list_playlists": {
      return prisma.playlist.findMany({ orderBy: { order: "asc" } });
    }

    case "create_playlist": {
      const data = z
        .object({
          name: z.string().min(1).max(60),
          description: z.string().max(300).optional(),
          color: z.string().regex(HEX_COLOR_RE).default("#7c9bff"),
          terms: z.string().min(1).max(300),
        })
        .parse(args);
      const baseSlug = slugify(data.name, "playlist");
      const existing = await prisma.playlist.findUnique({ where: { slug: baseSlug } });
      const slug = existing ? `${baseSlug}-${Date.now().toString(36)}` : baseSlug;
      return prisma.playlist.create({
        data: {
          slug,
          name: data.name,
          description: data.description ?? null,
          color: data.color,
          terms: data.terms,
        },
      });
    }

    case "delete_playlist": {
      const id = z.string().min(1).parse(args.id);
      await prisma.playlist.delete({ where: { id } });
      return { deleted: id };
    }

    case "list_youtube": {
      return prisma.youTubeEntry.findMany({ orderBy: { createdAt: "desc" } });
    }

    case "add_youtube": {
      const data = z
        .object({
          url: z.string().min(4).max(500),
          mode: z.enum(["auto", "video", "playlist"]).default("auto"),
          title: z.string().max(160).optional(),
          category: z.string().max(60).optional(),
        })
        .parse(args);
      const extracted = parseYouTubeInput(data.url, data.mode);
      if (!extracted) throw new Error("Invalid YouTube URL or ID");
      const title =
        data.title?.trim() ||
        (extracted.kind === "PLAYLIST" ? `YouTube Playlist (${extracted.youtubeId})` : `YouTube (${extracted.youtubeId})`);
      const thumbnailUrl =
        extracted.kind === "VIDEO" ? `https://i.ytimg.com/vi/${extracted.youtubeId}/hqdefault.jpg` : null;
      return prisma.youTubeEntry.upsert({
        where: { youtubeId: extracted.youtubeId },
        update: { kind: extracted.kind, title, category: data.category?.trim() || null },
        create: {
          kind: extracted.kind,
          youtubeId: extracted.youtubeId,
          title,
          thumbnailUrl,
          category: data.category?.trim() || null,
        },
      });
    }

    case "delete_youtube": {
      const id = z.string().min(1).parse(args.id);
      await prisma.youTubeEntry.delete({ where: { id } });
      return { deleted: id };
    }

    case "update_appearance": {
      const data = z
        .object({
          siteName: z.string().min(1).max(60).optional(),
          language: z.enum(["de", "en", "fr", "es", "ru", "pt", "it"]).optional(),
          themePreset: z.string().min(1).max(32).regex(/^[a-z0-9-]+$/).optional(),
          bgColor: z.string().regex(HEX_COLOR_RE).optional(),
          surfaceColor: z.string().regex(HEX_COLOR_RE).optional(),
          accentColor: z.string().regex(HEX_COLOR_RE).optional(),
          borderRadius: z.number().int().min(0).max(24).optional(),
          customCss: z
            .string()
            .max(20000)
            .refine((v) => !UNSAFE_CSS_RE.test(v), "Unsafe CSS expression rejected")
            .optional(),
        })
        .parse(args);
      const updated = await prisma.settings.upsert({
        where: { id: "singleton" },
        update: data,
        create: { id: "singleton", ...data },
      });
      return publicSettings(updated);
    }

    case "export_mvpt_config": {
      const [settings, libraries, channels, playlists, youtubeEntries] = await Promise.all([
        getOrCreateSettings(),
        prisma.library.findMany({ orderBy: { createdAt: "asc" } }),
        prisma.channel.findMany({ orderBy: { order: "asc" } }),
        prisma.playlist.findMany({ orderBy: { order: "asc" } }),
        prisma.youTubeEntry.findMany({ orderBy: { createdAt: "asc" } }),
      ]);
      return {
        format: "movpot-config",
        version: 1,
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
        },
        libraries: libraries.map((l) => ({ name: l.name, path: l.path, type: l.type })),
        channels: channels.map((c) => ({ slug: c.slug, name: c.name, description: c.description, color: c.color, kind: c.kind, genres: c.genres, seasonId: c.seasonId, order: c.order })),
        playlists: playlists.map((p) => ({ slug: p.slug, name: p.name, description: p.description, color: p.color, terms: p.terms, order: p.order })),
        youtubeEntries: youtubeEntries.map((y) => ({ kind: y.kind, youtubeId: y.youtubeId, title: y.title, channelName: y.channelName, category: y.category })),
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// ---------------------------------------------------------------------------
// Streamable HTTP MCP JSON-RPC 2.0 Endpoint (`POST /api/mcp`)
// ---------------------------------------------------------------------------
mcpRouter.get("/", (_req, res) => {
  res.json({
    protocol: "model-context-protocol",
    protocolVersion: "2025-03-26",
    serverInfo: { name: "movpot-mcp", version: "1.0.0" },
    transport: "streamable-http",
    endpoint: "/api/mcp",
    toolsCount: MCP_TOOLS.length,
    resourcesCount: MCP_RESOURCES.length,
    promptsCount: MCP_PROMPTS.length,
  });
});

mcpRouter.post("/", requireMcpAuth, asyncHandler( async (req, res) => {
  const body = req.body as { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
  const id = body?.id ?? null;

  if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return res.status(400).json({
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
    });
  }

  try {
    switch (body.method) {
      case "initialize":
        return res.json({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2025-03-26",
            capabilities: {
              tools: { listChanged: false },
              resources: { subscribe: false, listChanged: false },
              prompts: { listChanged: false },
            },
            serverInfo: { name: "movpot-mcp", version: "1.0.0" },
            instructions:
              "Connected to movpot self-hosted media server. Use tools to inspect libraries, recommend titles, create Live TV channels/playlists, embed YouTube videos/playlists, and customize theme & Custom CSS.",
          },
        });

      case "notifications/initialized":
        return res.status(204).end();

      case "ping":
        return res.json({ jsonrpc: "2.0", id, result: {} });

      case "tools/list":
        return res.json({ jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } });

      case "tools/call": {
        const toolName = String(body.params?.name ?? "");
        const toolArgs = (body.params?.arguments ?? {}) as Record<string, unknown>;
        try {
          const output = await executeTool(toolName, toolArgs);
          return res.json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
              isError: false,
            },
          });
        } catch (err) {
          return res.json({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
              isError: true,
            },
          });
        }
      }

      case "resources/list":
        return res.json({ jsonrpc: "2.0", id, result: { resources: MCP_RESOURCES } });

      case "resources/read": {
        const uri = String(body.params?.uri ?? "");
        if (uri === "movpot://overview") {
          const data = await executeTool("get_overview", {});
          return res.json({
            jsonrpc: "2.0",
            id,
            result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }] },
          });
        }
        if (uri === "movpot://theme") {
          const s = await getOrCreateSettings();
          const data = {
            themePreset: s.themePreset,
            bgColor: s.bgColor,
            surfaceColor: s.surfaceColor,
            accentColor: s.accentColor,
            borderRadius: s.borderRadius,
            customCss: s.customCss,
          };
          return res.json({
            jsonrpc: "2.0",
            id,
            result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }] },
          });
        }
        if (uri === "movpot://config.mvpt") {
          const data = await executeTool("export_mvpt_config", {});
          return res.json({
            jsonrpc: "2.0",
            id,
            result: { contents: [{ uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }] },
          });
        }
        return res.json({
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown resource URI: ${uri}` },
        });
      }

      case "prompts/list":
        return res.json({ jsonrpc: "2.0", id, result: { prompts: MCP_PROMPTS } });

      case "prompts/get": {
        const promptName = String(body.params?.name ?? "");
        const pArgs = (body.params?.arguments ?? {}) as Record<string, string>;
        const promptMap: Record<string, string> = {
          setup_movpot: `Inspect movpot using get_overview and list_libraries, then guide the user step by step in ${pArgs.language || "their language"} to organize libraries, Live TV channels, playlists, YouTube videos, and appearance.`,
          design_custom_theme: `Read movpot://theme, design a cohesive dark theme with vibe "${pArgs.vibe || "modern cinema"}" and clean Custom CSS, then apply it using update_appearance.`,
          organize_channels_and_playlists: `Call search_media and list_channels/list_playlists, then propose and create well-structured Live TV channels and playlists matching the actual library.`,
          recommend_something_to_watch: `Call search_media and list_youtube to recommend 3 great things to watch matching mood "${pArgs.mood || "anything good"}" from the user's real movpot collection.`,
        };
        const text = promptMap[promptName];
        if (!text) {
          return res.json({ jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown prompt: ${promptName}` } });
        }
        return res.json({
          jsonrpc: "2.0",
          id,
          result: {
            description: MCP_PROMPTS.find((p) => p.name === promptName)?.description ?? "",
            messages: [{ role: "user", content: { type: "text", text } }],
          },
        });
      }

      default:
        return res.json({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${body.method}` },
        });
    }
  } catch (err) {
    return res.json({
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: err instanceof Error ? err.message : "Internal MCP error" },
    });
  }
}));
