import { Router } from "express";
import { asyncHandler, requireAuth } from "../middleware/auth.js";

export const peopleRouter = Router();
peopleRouter.use(requireAuth);

interface PersonInfo {
  name: string;
  photoUrl: string | null;
  description: string | null;
  bio: string | null;
  wikiUrl: string | null;
}

const cache = new Map<string, { at: number; data: PersonInfo }>();
const TTL_MS = 24 * 60 * 60 * 1000;

async function wikiSummary(lang: "de" | "en", name: string): Promise<PersonInfo | null> {
  try {
    const res = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(name.replace(/ /g, "_"))}`, {
      headers: { "user-agent": "movpot/1.0", accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as {
      type?: string;
      title?: string;
      description?: string;
      extract?: string;
      thumbnail?: { source?: string };
      content_urls?: { desktop?: { page?: string } };
    };
    if (j.type === "disambiguation") return null;
    return {
      name,
      photoUrl: j.thumbnail?.source ?? null,
      description: j.description ?? null,
      bio: j.extract ?? null,
      wikiUrl: j.content_urls?.desktop?.page ?? null,
    };
  } catch {
    return null;
  }
}

// Public Wikipedia data: photo, short description and biography for a cast member (no API key needed).
peopleRouter.get("/info", asyncHandler(async (req, res) => {
  const name = typeof req.query.name === "string" ? req.query.name.trim().slice(0, 80) : "";
  if (!name) return res.status(400).json({ error: "name fehlt" });
  const hit = cache.get(name.toLowerCase());
  if (hit && Date.now() - hit.at < TTL_MS) return res.json(hit.data);
  const data =
    (await wikiSummary("de", name)) ??
    (await wikiSummary("en", name)) ?? { name, photoUrl: null, description: null, bio: null, wikiUrl: null };
  cache.set(name.toLowerCase(), { at: Date.now(), data });
  res.json(data);
}));
