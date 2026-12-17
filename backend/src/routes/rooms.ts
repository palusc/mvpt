import { randomBytes } from "node:crypto";
import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth, asyncHandler } from "../middleware/auth.js";

export const roomsRouter = Router();
roomsRouter.use(requireAuth);

export type ReactionKind = "heart" | "flame" | "thumbsUp" | "sparkles" | "party";

interface LiveParticipant {
  userId: string;
  name: string;
  avatar: string | null;
  lastSeenAt: number;
}

interface LiveMessage {
  id: string;
  userId: string;
  author: string;
  avatar: string | null;
  text: string;
  system?: boolean;
  createdAt: number;
}

interface LiveReaction {
  id: string;
  kind: ReactionKind;
  author: string;
  createdAt: number;
}

interface LiveRoomState {
  participants: Map<string, LiveParticipant>;
  messages: LiveMessage[];
  reactions: LiveReaction[];
}

const VALID_REACTIONS = new Set<ReactionKind>(["heart", "flame", "thumbsUp", "sparkles", "party"]);
const PARTICIPANT_TTL_MS = 25_000;
const REACTION_TTL_MS = 12_000;
const ACTIVE_ROOM_WINDOW_MS = 3 * 60 * 60 * 1000;

const liveRooms = new Map<string, LiveRoomState>();

function getLiveState(code: string): LiveRoomState {
  let state = liveRooms.get(code);
  if (!state) {
    state = { participants: new Map(), messages: [], reactions: [] };
    liveRooms.set(code, state);
  }
  return state;
}

function pruneLiveState(state: LiveRoomState, now = Date.now()) {
  for (const [uid, p] of state.participants) {
    if (now - p.lastSeenAt > PARTICIPANT_TTL_MS) {
      state.participants.delete(uid);
    }
  }
  state.reactions = state.reactions.filter((r) => now - r.createdAt <= REACTION_TTL_MS);
}

function touchParticipant(code: string, user: NonNullable<Express.Request["user"]>) {
  const state = getLiveState(code);
  const now = Date.now();
  pruneLiveState(state, now);
  state.participants.set(user.userId, {
    userId: user.userId,
    name: user.username || "Gast",
    avatar: user.avatar ?? null,
    lastSeenAt: now,
  });
  return state;
}

function appendSystemMessage(code: string, text: string) {
  const state = getLiveState(code);
  state.messages.push({
    id: randomBytes(6).toString("hex"),
    userId: "system",
    author: "System",
    avatar: null,
    text,
    system: true,
    createdAt: Date.now(),
  });
  if (state.messages.length > 120) {
    state.messages.splice(0, state.messages.length - 120);
  }
}

function generateCode(): string {
  return randomBytes(3).toString("hex").toUpperCase();
}

function serializeMedia<T extends { sizeBytes: bigint | null }>(item: T) {
  return { ...item, sizeBytes: item.sizeBytes?.toString() ?? null };
}

roomsRouter.get("/", asyncHandler( async (_req, res) => {
  const cutoff = new Date(Date.now() - ACTIVE_ROOM_WINDOW_MS);
  const rooms = await prisma.watchRoom.findMany({
    where: { updatedAt: { gte: cutoff } },
    include: { mediaItem: true },
    orderBy: { updatedAt: "desc" },
    take: 24,
  });

  const hostIds = Array.from(new Set(rooms.map((r) => r.hostUserId)));
  const hosts = hostIds.length
    ? await prisma.user.findMany({
        where: { id: { in: hostIds } },
        select: { id: true, username: true, avatar: true },
      })
    : [];
  const hostMap = new Map(hosts.map((h) => [h.id, h]));

  const now = Date.now();
  const payload = rooms.map((room) => {
    const state = liveRooms.get(room.code);
    if (state) pruneLiveState(state, now);
    const host = hostMap.get(room.hostUserId);
    return {
      ...room,
      hostName: host?.username ?? "Host",
      hostAvatar: host?.avatar ?? null,
      participantCount: state ? state.participants.size : 0,
      mediaItem: serializeMedia(room.mediaItem),
    };
  });

  // Empty rooms only stay listed for a few minutes after creation.
  res.json(payload.filter((r) => r.participantCount > 0 || now - r.createdAt.getTime() < 10 * 60_000));
}));

roomsRouter.post("/", asyncHandler( async (req, res) => {
  const mediaItemId = String(req.body?.mediaItemId ?? "");
  const item = await prisma.mediaItem.findUnique({ where: { id: mediaItemId } });
  if (!item) return res.status(404).json({ error: "Media item not found" });

  let code = generateCode();
  for (let i = 0; i < 5 && (await prisma.watchRoom.findUnique({ where: { code } })); i++) {
    code = generateCode();
  }

  // Weiterschauen: die Party startet dort, wo der Host gerade war.
  const progress = await prisma.progress.findUnique({
    where: { userId_mediaItemId: { userId: req.user!.userId, mediaItemId } },
  });
  const nearEnd = item.durationSec && progress ? progress.positionSec > item.durationSec - 30 : false;
  const startAt = progress && progress.positionSec > 10 && !nearEnd ? progress.positionSec : 0;

  const room = await prisma.watchRoom.create({
    data: { code, mediaItemId, hostUserId: req.user!.userId, positionSec: startAt },
  });
  touchParticipant(code, req.user!);
  appendSystemMessage(code, `${req.user!.username || "Host"} hat die Watch Party gestartet.`);
  res.status(201).json(room);
}));

roomsRouter.get("/:code", asyncHandler( async (req, res) => {
  const code = req.params.code.toUpperCase();
  const room = await prisma.watchRoom.findUnique({
    where: { code },
    include: { mediaItem: true },
  });
  if (!room) return res.status(404).json({ error: "Room not found" });

  const state = touchParticipant(code, req.user!);
  const host = await prisma.user.findUnique({
    where: { id: room.hostUserId },
    select: { username: true, avatar: true },
  });

  res.json({
    ...room,
    hostName: host?.username ?? "Host",
    hostAvatar: host?.avatar ?? null,
    mediaItem: serializeMedia(room.mediaItem),
    participants: Array.from(state.participants.values()).map(({ userId, name, avatar }) => ({
      userId,
      name,
      avatar,
    })),
    messages: state.messages,
    reactions: state.reactions,
  });
}));

roomsRouter.put("/:code", asyncHandler( async (req, res) => {
  const code = req.params.code.toUpperCase();
  const positionSec = Number(req.body?.positionSec);
  const isPlaying = Boolean(req.body?.isPlaying);
  if (!Number.isFinite(positionSec) || positionSec < 0) {
    return res.status(400).json({ error: "positionSec must be a non-negative number" });
  }
  const room = await prisma.watchRoom
    .update({
      where: { code },
      data: { positionSec, isPlaying },
    })
    .catch(() => null);
  if (!room) return res.status(404).json({ error: "Room not found" });
  touchParticipant(code, req.user!);
  res.json(room);
}));

roomsRouter.delete("/:code", asyncHandler( async (req, res) => {
  const code = req.params.code.toUpperCase();
  const room = await prisma.watchRoom.findUnique({ where: { code } });
  if (!room) return res.status(404).json({ error: "Room not found" });
  if (room.hostUserId !== req.user!.userId) {
    return res.status(403).json({ error: "Nur der Host kann den Raum schließen." });
  }
  await prisma.watchRoom.delete({ where: { code } }).catch(() => {});
  liveRooms.delete(code);
  res.json({ ok: true });
}));

roomsRouter.post("/:code/messages", asyncHandler( async (req, res) => {
  const code = req.params.code.toUpperCase();
  const text = String(req.body?.text ?? "").trim();
  if (!text || text.length > 400) {
    return res.status(400).json({ error: "Nachricht muss zwischen 1 und 400 Zeichen lang sein." });
  }
  const room = await prisma.watchRoom.findUnique({ where: { code } });
  if (!room) return res.status(404).json({ error: "Room not found" });

  const state = touchParticipant(code, req.user!);
  const msg: LiveMessage = {
    id: randomBytes(6).toString("hex"),
    userId: req.user!.userId,
    author: req.user!.username || "Gast",
    avatar: req.user!.avatar ?? null,
    text,
    createdAt: Date.now(),
  };
  state.messages.push(msg);
  if (state.messages.length > 120) {
    state.messages.splice(0, state.messages.length - 120);
  }
  await prisma.watchRoom.update({ where: { code }, data: { updatedAt: new Date() } }).catch(() => {});
  res.status(201).json(msg);
}));

roomsRouter.post("/:code/reactions", asyncHandler( async (req, res) => {
  const code = req.params.code.toUpperCase();
  const kind = String(req.body?.kind ?? "") as ReactionKind;
  if (!VALID_REACTIONS.has(kind)) {
    return res.status(400).json({ error: "Invalid reaction kind" });
  }
  const room = await prisma.watchRoom.findUnique({ where: { code } });
  if (!room) return res.status(404).json({ error: "Room not found" });

  const state = touchParticipant(code, req.user!);
  const reaction: LiveReaction = {
    id: randomBytes(6).toString("hex"),
    kind,
    author: req.user!.username || "Gast",
    createdAt: Date.now(),
  };
  state.reactions.push(reaction);
  if (state.reactions.length > 40) {
    state.reactions.splice(0, state.reactions.length - 40);
  }
  res.status(201).json(reaction);
}));

roomsRouter.patch("/:code/media", asyncHandler( async (req, res) => {
  const code = req.params.code.toUpperCase();
  const mediaItemId = String(req.body?.mediaItemId ?? "");
  const item = await prisma.mediaItem.findUnique({ where: { id: mediaItemId } });
  if (!item) return res.status(404).json({ error: "Media item not found" });

  const room = await prisma.watchRoom
    .update({
      where: { code },
      data: { mediaItemId, positionSec: 0, isPlaying: true },
      include: { mediaItem: true },
    })
    .catch(() => null);
  if (!room) return res.status(404).json({ error: "Room not found" });

  touchParticipant(code, req.user!);
  appendSystemMessage(code, `${req.user!.username || "Teilnehmer"} hat zu „${item.title}“ gewechselt.`);
  res.json({
    ...room,
    mediaItem: serializeMedia(room.mediaItem),
  });
}));
