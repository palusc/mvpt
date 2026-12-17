import { Router } from "express";
import { z } from "zod";
import { requireAdmin, requireAuth, asyncHandler } from "../middleware/auth.js";
import {
  analyzeLibraryOptimization,
  cancelOptimizerQueue,
  detectOptimizerCapabilities,
  enqueueOptimizationJobs,
  getOptimizerState,
  MaxResolution,
  OptimizerPresetId,
} from "../services/optimizer.js";

export const optimizerRouter = Router();

const VALID_PRESETS = ["h264_hq", "hevc_hq", "av1_hq", "remux_mp4", "vmaf_target"] as const;
const VALID_RESOLUTIONS = ["original", "1080p", "720p"] as const;

const startSchema = z.object({
  mediaItemIds: z.array(z.string().min(1)).min(1).max(500),
  preset: z.enum(VALID_PRESETS).default("h264_hq"),
  maxResolution: z.enum(VALID_RESOLUTIONS).default("original"),
  keepOriginal: z.boolean().default(false),
  minSavingsPercent: z.number().int().min(0).max(80).default(8),
  targetVmaf: z.number().int().min(70).max(100).optional(),
});

optimizerRouter.get("/capabilities", requireAuth, requireAdmin, (_req, res) => {
  res.json(detectOptimizerCapabilities());
});

optimizerRouter.get("/status", requireAuth, requireAdmin, (_req, res) => {
  res.json(getOptimizerState());
});

optimizerRouter.get("/analyze", requireAuth, requireAdmin, asyncHandler( async (req, res) => {
  const rawPreset = typeof req.query.preset === "string" ? req.query.preset : "h264_hq";
  const preset: OptimizerPresetId = (VALID_PRESETS as readonly string[]).includes(rawPreset)
    ? (rawPreset as OptimizerPresetId)
    : "h264_hq";
  const libraryId = typeof req.query.libraryId === "string" && req.query.libraryId.trim() ? req.query.libraryId.trim() : undefined;

  const analysis = await analyzeLibraryOptimization(preset, libraryId);
  res.json(analysis);
}));

optimizerRouter.post("/start", requireAuth, requireAdmin, asyncHandler( async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  try {
    const result = await enqueueOptimizationJobs({
      mediaItemIds: parsed.data.mediaItemIds,
      preset: parsed.data.preset as OptimizerPresetId,
      maxResolution: parsed.data.maxResolution as MaxResolution,
      keepOriginal: parsed.data.keepOriginal,
      minSavingsPercent: parsed.data.minSavingsPercent,
      targetVmaf: parsed.data.targetVmaf,
    });
    res.status(202).json({ ...result, state: getOptimizerState() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Start fehlgeschlagen" });
  }
}));

optimizerRouter.post("/cancel", requireAuth, requireAdmin, (_req, res) => {
  cancelOptimizerQueue(true);
  res.json({ ok: true, state: getOptimizerState() });
});
