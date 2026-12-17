import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { resolveJwtSecret } from "../config.js";
import { prisma } from "../db.js";

const JWT_SECRET = resolveJwtSecret();

export interface AuthPayload {
  userId: string;
  username: string;
  isAdmin: boolean;
  isAdminProfile?: boolean;
  via?: "password" | "family" | "device";
  avatar?: string | null;
  // Short stamp of the password hash at issue time. Compared against the
  // current DB hash on every request, so a password change kills old tokens.
  pv?: string;
  // Short stamp of the Family-PIN hash at issue time, so changing the
  // Family-PIN immediately invalidates all previously unlocked sessions.
  fv?: string;
  kind?: "profile" | "family";
}

export interface FamilyTokenPayload {
  kind: "family";
  fv: string;
}

/** Token-version stamp without a schema column: changes whenever the secret hash does. */
export function passwordStamp(secretHash: string): string {
  return createHash("sha256").update(secretHash).digest("hex").slice(0, 12);
}

/** Constant-time equality for plaintext secrets (used only for env-var overrides). */
export function safeSecretEqual(input: string, expected: string): boolean {
  const a = createHash("sha256").update(input).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Effective Family-PIN stamp: env FAMILY_PASSWORD wins over DB viewerPasswordHash. */
export function effectiveFamilyStamp(viewerPasswordHash: string | null | undefined): string | null {
  const envFamily = process.env.FAMILY_PASSWORD?.trim();
  if (envFamily) return passwordStamp(`env-family:${envFamily}`);
  if (viewerPasswordHash) return passwordStamp(viewerPasswordHash);
  return null;
}

/** Effective Admin password stamp: env ADMIN_PASSWORD wins over DB passwordHash. */
export function effectiveAdminStamp(dbPasswordHash: string): string {
  const envAdmin = process.env.ADMIN_PASSWORD?.trim();
  if (envAdmin) return passwordStamp(`env-admin:${envAdmin}`);
  return passwordStamp(dbPasswordHash);
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export function signToken(payload: AuthPayload, opts?: { expiresIn?: number }): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: opts?.expiresIn ?? 30 * 24 * 3600 });
}

export function signFamilyToken(fv: string): string {
  const payload: FamilyTokenPayload = { kind: "family", fv };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: 365 * 24 * 3600 });
}

export function verifyFamilyToken(token: string | null | undefined): FamilyTokenPayload | null {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as Partial<FamilyTokenPayload>;
    if (decoded.kind !== "family" || typeof decoded.fv !== "string" || !decoded.fv) {
      return null;
    }
    return { kind: "family", fv: decoded.fv };
  } catch {
    return null;
  }
}

/** CSRF check for cookie-authenticated POST/PUT/PATCH/DELETE endpoints. */
export function verifyCsrfOrigin(req: Request): boolean {
  if (req.headers["x-requested-with"]) return true;
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser or same-origin without Origin header
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost) && originHost === expectedHost;
  } catch {
    return false;
  }
}

/** Express 4 does not forward rejected promises from async handlers to the error
 * middleware, so without this a throw (bad Prisma query, malformed input, …)
 * hangs the request forever instead of returning a 500. */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res, next)).catch(next);
}

/** Loopback, private LAN, link-local, and Tailscale CGNAT helper. */
export function isHomeIp(ip: string | undefined): boolean {
  if (!ip) return false;
  const v = ip.replace(/^::ffff:/, "");
  if (v === "::1") return true;
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

function readToken(req: Request): AuthPayload | { error: string; status: number } {
  const header = req.headers.authorization;
  const headerToken = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  const queryToken = typeof req.query.token === "string" ? req.query.token : undefined;
  const token = headerToken ?? queryToken;
  if (!token) return { error: "Missing token", status: 401 };
  try {
    const payload = jwt.verify(token, JWT_SECRET) as AuthPayload;
    // Family-unlock tokens and legacy household tokens are not profile/admin sessions.
    if (!payload.userId || payload.kind === "family" || (payload as { kind?: string }).kind === "household") {
      return { error: "Invalid or expired token", status: 401 };
    }
    return payload;
  } catch {
    return { error: "Invalid or expired token", status: 401 };
  }
}

/** Normal API access: signed-in viewer profile or admin.
 * Re-checks DB on every request:
 * - Deleted profile/admin immediately 401s.
 * - Changing the Family-PIN immediately invalidates all family viewer sessions.
 * - Changing the Admin-Passwort immediately invalidates all admin sessions. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const result = readToken(req);
  if ("error" in result) return res.status(result.status).json({ error: result.error });

  let user: { isAdmin: boolean; passwordHash: string; avatar: string | null; username: string } | null;
  let viewerPasswordHash: string | null = null;
  try {
    const [u, s] = await Promise.all([
      prisma.user.findUnique({
        where: { id: result.userId },
        select: { isAdmin: true, passwordHash: true, avatar: true, username: true },
      }),
      result.via === "family" || !result.isAdmin
        ? prisma.settings.findUnique({
            where: { id: "singleton" },
            select: { viewerPasswordHash: true },
          })
        : Promise.resolve(null),
    ]);
    user = u;
    viewerPasswordHash = s?.viewerPasswordHash ?? null;
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  if (!user) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  if (result.via === "family") {
    // Family-profile sessions can never assume admin privileges.
    if (user.isAdmin) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
    const famStamp = effectiveFamilyStamp(viewerPasswordHash);
    if (famStamp && result.fv !== famStamp) {
      return res.status(401).json({ error: "Family-PIN wurde geändert — bitte erneut eingeben." });
    }
    req.user = {
      ...result,
      username: user.username,
      isAdmin: false,
      isAdminProfile: false,
      avatar: user.avatar,
    };
    return next();
  }

  if (user.isAdmin) {
    const expectedAdminPv = effectiveAdminStamp(user.passwordHash);
    if (result.pv !== expectedAdminPv) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
    req.user = {
      ...result,
      username: user.username,
      isAdmin: true,
      isAdminProfile: true,
      via: "password",
      avatar: user.avatar,
    };
    return next();
  }

  // Legacy viewer password/device tokens: still validate password stamp AND family stamp if set.
  if (result.pv !== passwordStamp(user.passwordHash)) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
  const famStamp = effectiveFamilyStamp(viewerPasswordHash);
  if (famStamp && result.fv !== famStamp) {
    return res.status(401).json({ error: "Family-PIN wurde geändert — bitte erneut eingeben." });
  }
  req.user = {
    ...result,
    username: user.username,
    isAdmin: false,
    isAdminProfile: false,
    avatar: user.avatar,
  };
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user?.isAdmin || req.user?.via !== "password") {
    return res.status(403).json({ error: "Admin access required" });
  }
  next();
}
