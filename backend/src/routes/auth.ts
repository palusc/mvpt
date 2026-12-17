import bcrypt from "bcryptjs";
import type { Request, Response } from "express";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import {
  asyncHandler,
  effectiveAdminStamp,
  effectiveFamilyStamp,
  passwordStamp,
  requireAdmin,
  requireAuth,
  safeSecretEqual,
  signFamilyToken,
  signToken,
  verifyCsrfOrigin,
  verifyFamilyToken,
} from "../middleware/auth.js";
import { clearFailures, isLocked, recordFailure } from "../middleware/rateLimit.js";
import { getOrCreateSettings } from "./settings.js";

export const authRouter = Router();

const FAMILY_COOKIE = "movpot_family";

const setupSchema = z.object({
  password: z.string().min(8, "Admin-Passwort muss mindestens 8 Zeichen haben.").max(128),
  familyPassword: z
    .string()
    .trim()
    .max(128)
    .optional()
    .refine((v) => !v || v.length >= 4, "Family-PIN muss mindestens 4 Zeichen haben."),
  siteName: z.string().trim().min(1).max(60).optional(),
  firstProfileName: z.string().trim().max(32).optional(),
});

const adminLoginSchema = z.object({
  password: z.string().min(1).max(128),
});

const changeAdminPasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8, "Neues Admin-Passwort muss mindestens 8 Zeichen haben.").max(128),
});

const setFamilyPasswordSchema = z.object({
  familyPassword: z
    .string()
    .trim()
    .max(128)
    .nullable()
    .refine((v) => v === null || v === "" || v.length >= 4, "Family-PIN muss mindestens 4 Zeichen haben."),
});

const familyUnlockSchema = z.object({
  pin: z.string().trim().min(1).max(128),
});

const selectProfileSchema = z.object({
  profileId: z.string().min(1),
  pin: z.string().regex(/^\d{4,8}$/).optional(),
});

const updateMeSchema = z.object({
  username: z.string().trim().min(1).max(32).optional(),
  avatar: z.string().regex(/^[a-z0-9_-]{1,32}$/).nullable().optional(),
});

const publicUser = (u: { id: string; username: string; isAdmin: boolean; avatar: string | null }) => ({
  id: u.id,
  username: u.username,
  isAdmin: u.isAdmin,
  avatar: u.avatar ?? null,
});

function familyTokenFrom(req: Request): string | null {
  const header = req.headers["x-family-token"];
  if (typeof header === "string" && header.trim()) return header.trim();
  const raw = req.headers.cookie;
  const cookie = Array.isArray(raw) ? raw.join("; ") : (raw ?? "");
  for (const part of cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === FAMILY_COOKIE) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return rest.join("=");
      }
    }
  }
  return null;
}

function setFamilyCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const maxAgeSec = 365 * 24 * 60 * 60;
  const attrs = [
    `${FAMILY_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAgeSec}`,
    "HttpOnly",
    isHttps ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax",
  ];
  res.append("Set-Cookie", attrs.join("; "));
}

function clearFamilyCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const attrs = [
    `${FAMILY_COOKIE}=`,
    "Path=/",
    "Max-Age=0",
    "HttpOnly",
    isHttps ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax",
  ];
  res.append("Set-Cookie", attrs.join("; "));
}

async function listPublicProfiles() {
  const rows = await prisma.user.findMany({
    where: { isAdmin: false },
    select: { id: true, username: true, avatar: true, pinHash: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((u) => ({
    id: u.id,
    name: u.username,
    hasPin: Boolean(u.pinHash),
    avatar: u.avatar ?? null,
  }));
}

async function getAdminRow() {
  return prisma.user.findFirst({
    where: { isAdmin: true },
    orderBy: { createdAt: "asc" },
  });
}

async function ensureAdminRowForEnv(envAdminPassword: string) {
  const existing = await getAdminRow();
  if (existing) return existing;
  return prisma.user.upsert({
    where: { username: "admin" },
    update: { isAdmin: true },
    create: {
      username: "admin",
      passwordHash: await bcrypt.hash(envAdminPassword, 12),
      isAdmin: true,
    },
  });
}

function issueAdminToken(admin: { id: string; username: string; avatar: string | null; passwordHash: string }): string {
  return signToken({
    userId: admin.id,
    username: admin.username,
    isAdmin: true,
    isAdminProfile: true,
    avatar: admin.avatar ?? null,
    via: "password",
    pv: effectiveAdminStamp(admin.passwordHash),
    kind: "profile",
  });
}

// ---------------------------------------------------------------------------
// Setup status & first-run claim (password-only Admin + optional Family-PIN)
// ---------------------------------------------------------------------------

authRouter.get(
  "/setup-status",
  asyncHandler(async (_req, res) => {
    const [adminCount, settings] = await Promise.all([
      prisma.user.count({ where: { isAdmin: true } }),
      getOrCreateSettings(),
    ]);
    const envAdmin = Boolean(process.env.ADMIN_PASSWORD?.trim());
    const famStamp = effectiveFamilyStamp(settings.viewerPasswordHash);
    res.json({
      needsSetup: adminCount === 0 && !envAdmin,
      familyPinSet: Boolean(famStamp),
    });
  }),
);

// One-time bootstrap: sets Admin-Passwort (+ optional Family-PIN & first profile).
// Atomically locks once an admin exists or when ADMIN_PASSWORD env is configured.
authRouter.post(
  "/register",
  asyncHandler(async (req, res) => {
    if (process.env.ADMIN_PASSWORD?.trim()) {
      return res.status(403).json({ error: "Einrichtung ist über Umgebungsvariable gesperrt." });
    }
    const parsed = setupSchema.safeParse(req.body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? "Ungültige Eingaben.";
      return res.status(400).json({ error: msg });
    }
    const { password, familyPassword, siteName, firstProfileName } = parsed.data;
    const passwordHash = await bcrypt.hash(password, 12);
    const familyHash = familyPassword && familyPassword.length >= 4 ? await bcrypt.hash(familyPassword, 12) : null;

    const admin = await prisma.$transaction(async (tx) => {
      const adminCount = await tx.user.count({ where: { isAdmin: true } });
      if (adminCount > 0) return null;
      const created = await tx.user.create({
        data: { username: "admin", passwordHash, isAdmin: true },
      });
      await tx.settings.upsert({
        where: { id: "singleton" },
        update: {
          ...(siteName ? { siteName } : {}),
          allowRegistration: false,
          ...(familyHash ? { viewerPasswordHash: familyHash } : {}),
        },
        create: {
          id: "singleton",
          ...(siteName ? { siteName } : {}),
          allowRegistration: false,
          ...(familyHash ? { viewerPasswordHash: familyHash } : {}),
        },
      });
      const profileName = firstProfileName?.trim();
      if (profileName && profileName.toLowerCase() !== "admin") {
        await tx.user.create({
          data: { username: profileName, passwordHash: "", isAdmin: false, isProfile: true },
        });
      }
      return created;
    });

    if (!admin) {
      return res.status(403).json({ error: "Einrichtung ist bereits abgeschlossen." });
    }

    const token = issueAdminToken(admin);
    res.status(201).json({ token, user: publicUser(admin) });
  }),
);

// ---------------------------------------------------------------------------
// Admin password-only login & credential management (NO admin username)
// ---------------------------------------------------------------------------

const handleAdminLogin = asyncHandler(async (req, res) => {
  const parsed = adminLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Bitte Admin-Passwort eingeben." });
  }
  const { password } = parsed.data;
  const key = `admin-login:${req.ip ?? ""}`;
  if (isLocked(key)) {
    return res.status(429).json({ error: "Zu viele Versuche, bitte eine Minute warten." });
  }

  const envAdmin = process.env.ADMIN_PASSWORD?.trim();
  if (envAdmin) {
    if (!safeSecretEqual(password, envAdmin)) {
      recordFailure(key);
      return res.status(401).json({ error: "Falsches Admin-Passwort." });
    }
    clearFailures(key);
    const admin = await ensureAdminRowForEnv(envAdmin);
    return res.json({ token: issueAdminToken(admin), user: publicUser(admin) });
  }

  const admin = await getAdminRow();
  if (!admin || !admin.passwordHash || !(await bcrypt.compare(password, admin.passwordHash))) {
    recordFailure(key);
    return res.status(401).json({ error: "Falsches Admin-Passwort." });
  }
  clearFailures(key);
  res.json({ token: issueAdminToken(admin), user: publicUser(admin) });
});

authRouter.post("/admin-login", handleAdminLogin);
authRouter.post("/login", handleAdminLogin);

authRouter.put(
  "/admin-password",
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    if (process.env.ADMIN_PASSWORD?.trim()) {
      return res.status(409).json({
        error: "Das Admin-Passwort wird über die Umgebungsvariable ADMIN_PASSWORD verwaltet.",
      });
    }
    const parsed = changeAdminPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." });
    }
    const admin = await prisma.user.findUnique({ where: { id: req.user!.userId } });
    if (!admin || !admin.isAdmin) {
      return res.status(404).json({ error: "Admin nicht gefunden." });
    }
    const ok = await bcrypt.compare(parsed.data.currentPassword, admin.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: "Aktuelles Admin-Passwort ist falsch." });
    }
    const nextHash = await bcrypt.hash(parsed.data.newPassword, 12);
    const updated = await prisma.user.update({
      where: { id: admin.id },
      data: { passwordHash: nextHash },
    });
    res.json({ token: issueAdminToken(updated) });
  }),
);

authRouter.put(
  "/family-password",
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    if (process.env.FAMILY_PASSWORD?.trim()) {
      return res.status(409).json({
        error: "Der Family-PIN wird über die Umgebungsvariable FAMILY_PASSWORD verwaltet.",
      });
    }
    const parsed = setFamilyPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Ungültiger Family-PIN." });
    }
    const raw = parsed.data.familyPassword?.trim() || null;
    const hash = raw ? await bcrypt.hash(raw, 12) : null;
    await getOrCreateSettings();
    await prisma.settings.update({
      where: { id: "singleton" },
      data: { viewerPasswordHash: hash },
    });
    res.json({ familyPinSet: Boolean(hash) });
  }),
);

// ---------------------------------------------------------------------------
// Viewer Family-PIN gate + instant Netflix-style Profile Picker (no login!)
// ---------------------------------------------------------------------------

authRouter.get(
  "/family-status",
  asyncHandler(async (req, res) => {
    const [adminCount, settings] = await Promise.all([
      prisma.user.count({ where: { isAdmin: true } }),
      getOrCreateSettings(),
    ]);
    const needsSetup = adminCount === 0 && !process.env.ADMIN_PASSWORD?.trim();
    if (needsSetup) {
      return res.json({ needsSetup: true, familyPinRequired: false, unlocked: false, profiles: [] });
    }

    const famStamp = effectiveFamilyStamp(settings.viewerPasswordHash);
    if (!famStamp) {
      const profiles = await listPublicProfiles();
      return res.json({ needsSetup: false, familyPinRequired: false, unlocked: true, profiles });
    }

    const verified = verifyFamilyToken(familyTokenFrom(req));
    if (!verified || verified.fv !== famStamp) {
      return res.json({ needsSetup: false, familyPinRequired: true, unlocked: false, profiles: [] });
    }

    const profiles = await listPublicProfiles();
    res.json({ needsSetup: false, familyPinRequired: true, unlocked: true, profiles });
  }),
);

authRouter.post(
  "/family-unlock",
  asyncHandler(async (req, res) => {
    if (!verifyCsrfOrigin(req)) {
      return res.status(403).json({ error: "Ungültige Anfragequelle." });
    }
    const parsed = familyUnlockSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Bitte Family-PIN eingeben." });
    }
    const key = `family-unlock:${req.ip ?? ""}`;
    if (isLocked(key)) {
      return res.status(429).json({ error: "Zu viele Versuche, bitte eine Minute warten." });
    }

    const settings = await getOrCreateSettings();
    const famStamp = effectiveFamilyStamp(settings.viewerPasswordHash);
    if (!famStamp) {
      clearFailures(key);
      const profiles = await listPublicProfiles();
      return res.json({ familyToken: null, profiles });
    }

    const envFamily = process.env.FAMILY_PASSWORD?.trim();
    const ok = envFamily
      ? safeSecretEqual(parsed.data.pin, envFamily)
      : settings.viewerPasswordHash
        ? await bcrypt.compare(parsed.data.pin, settings.viewerPasswordHash)
        : false;

    if (!ok) {
      recordFailure(key);
      return res.status(401).json({ error: "Falscher Family-PIN." });
    }

    clearFailures(key);
    const familyToken = signFamilyToken(famStamp);
    setFamilyCookie(req, res, familyToken);
    const profiles = await listPublicProfiles();
    res.json({ familyToken, profiles });
  }),
);

authRouter.post(
  "/family-lock",
  asyncHandler(async (req, res) => {
    if (!verifyCsrfOrigin(req)) {
      return res.status(403).json({ error: "Ungültige Anfragequelle." });
    }
    clearFamilyCookie(req, res);
    res.status(204).end();
  }),
);

authRouter.post(
  "/select-profile",
  asyncHandler(async (req, res) => {
    if (!verifyCsrfOrigin(req)) {
      return res.status(403).json({ error: "Ungültige Anfragequelle." });
    }
    const parsed = selectProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Ungültige Profilauswahl." });
    }
    const { profileId, pin } = parsed.data;

    const settings = await getOrCreateSettings();
    const famStamp = effectiveFamilyStamp(settings.viewerPasswordHash);
    if (famStamp) {
      const verified = verifyFamilyToken(familyTokenFrom(req));
      if (!verified || verified.fv !== famStamp) {
        return res.status(401).json({ error: "Bitte zuerst den Family-PIN eingeben." });
      }
    }

    // Strictly restrict profile selection to non-admin viewer profiles.
    const profile = await prisma.user.findFirst({
      where: { id: profileId, isAdmin: false },
    });
    if (!profile) {
      return res.status(404).json({ error: "Profil nicht gefunden." });
    }

    if (profile.pinHash) {
      const pinKey = `profile-pin:${profile.id}:${req.ip ?? ""}`;
      if (isLocked(pinKey)) {
        return res.status(429).json({ error: "Zu viele Versuche, bitte eine Minute warten." });
      }
      if (!pin || !(await bcrypt.compare(pin, profile.pinHash))) {
        recordFailure(pinKey);
        return res.status(401).json({ error: "Falsche Profil-PIN." });
      }
      clearFailures(pinKey);
    }

    const token = signToken(
      {
        userId: profile.id,
        username: profile.username,
        isAdmin: false,
        isAdminProfile: false,
        avatar: profile.avatar ?? null,
        via: "family",
        fv: famStamp ?? "open",
        pv: passwordStamp(profile.passwordHash),
        kind: "profile",
      },
      { expiresIn: 365 * 24 * 3600 },
    );

    res.json({ token, user: publicUser(profile) });
  }),
);

// ---------------------------------------------------------------------------
// Current profile ("Mein Bereich") — name & avatar only, no password/signup
// ---------------------------------------------------------------------------

authRouter.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.userId } });
    if (!user) return res.status(404).json({ error: "Profil nicht gefunden." });
    res.json(publicUser(user));
  }),
);

authRouter.patch(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = updateMeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Profilname (1–32 Zeichen) oder Avatar ungültig." });
    }
    const data: { username?: string; avatar?: string | null } = {};
    if (parsed.data.username !== undefined) {
      if (parsed.data.username.toLowerCase() === "admin" && !req.user!.isAdmin) {
        return res.status(409).json({ error: "Dieser Profilname ist reserviert." });
      }
      const taken = await prisma.user.findUnique({ where: { username: parsed.data.username } });
      if (taken && taken.id !== req.user!.userId) {
        return res.status(409).json({ error: "Profilname ist bereits vergeben." });
      }
      data.username = parsed.data.username;
    }
    if (parsed.data.avatar !== undefined) data.avatar = parsed.data.avatar;

    const user = await prisma.user.update({ where: { id: req.user!.userId }, data });
    const settings = await getOrCreateSettings();
    const famStamp = effectiveFamilyStamp(settings.viewerPasswordHash);
    const token = user.isAdmin
      ? issueAdminToken(user)
      : signToken(
          {
            userId: user.id,
            username: user.username,
            isAdmin: false,
            isAdminProfile: false,
            avatar: user.avatar ?? null,
            via: "family",
            fv: famStamp ?? "open",
            pv: passwordStamp(user.passwordHash),
            kind: "profile",
          },
          { expiresIn: 365 * 24 * 3600 },
        );
    res.json({ ...publicUser(user), token });
  }),
);
