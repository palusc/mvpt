const TOKEN_KEY = "movpot_token";

// Lightweight in-memory stale-while-revalidate cache so tab switches render instantly with zero flicker.
const memCache = new Map<string, unknown>();

export function getCached<T>(key: string, fallback: T): T {
  return memCache.has(key) ? (memCache.get(key) as T) : fallback;
}

export function setCached<T>(key: string, value: T): T {
  memCache.set(key, value);
  return value;
}

// Short-lived GET deduplication & response cache (skipped for live polling endpoints like /rooms)
const inflightGets = new Map<string, Promise<unknown>>();
const freshGets = new Map<string, { ts: number; data: unknown }>();
const FRESH_TTL_MS = 12_000;

export function clearMemCache() {
  memCache.clear();
  inflightGets.clear();
  freshGets.clear();
}

let fallbackToken: string | null = null;
// Optional in-memory fallback alongside the HttpOnly Partitioned movpot_family cookie.
let memFamilyToken: string | null = null;

export function setFamilyToken(token: string | null) {
  memFamilyToken = token;
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? fallbackToken;
  } catch {
    return fallbackToken;
  }
}

export function setToken(token: string) {
  clearMemCache();
  fallbackToken = token;
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function clearToken() {
  clearMemCache();
  fallbackToken = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem("movpot_device_token");
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export interface Session {
  /** Every account token is a signed-in profile now. Kept for old tokens. */
  kind: "profile";
  name: string;
  isAdmin: boolean;
  avatar: string | null;
}

export function getSession(): Session | null {
  const token = getToken();
  if (!token) return null;
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const payload = JSON.parse(atob(padded));
    return {
      kind: "profile",
      name: payload.username ?? "",
      isAdmin: Boolean(payload.isAdmin || payload.isAdminProfile),
      avatar: typeof payload.avatar === "string" ? payload.avatar : null,
    };
  } catch {
    return null;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const isCacheableGet = method === "GET" && !path.startsWith("/rooms");

  if (method !== "GET") {
    freshGets.clear();
  }

  if (isCacheableGet) {
    const hit = freshGets.get(path);
    if (hit && Date.now() - hit.ts < FRESH_TTL_MS) {
      return hit.data as T;
    }
    const existing = inflightGets.get(path);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const run = (async (): Promise<T> => {
    const token = getToken();
    const fetchOpts: RequestInit = {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "movpot",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(memFamilyToken ? { "X-Family-Token": memFamilyToken } : {}),
        ...options.headers,
      },
    };
    let res!: Response;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        res = await fetch(`/api${path}`, fetchOpts);
        if (res.status !== 502 && res.status !== 503 && res.status !== 504) break;
      } catch (err) {
        if (attempt === 3 || options.signal?.aborted) throw err;
      }
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
    const isAuthCall = path.startsWith("/auth/");
    if (res.status === 401 && token && !isAuthCall) {
      // Stale/invalid token (e.g. Family-PIN changed or server reset): go back to profile selection.
      clearToken();
      window.location.href = "/profiles";
      throw new Error("Sitzung abgelaufen");
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const message = typeof body.error === "string" ? body.error : body.error ? JSON.stringify(body.error) : null;
      throw new Error(message ?? `Request failed: ${res.status}`);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!text) return undefined as T;
    const data = JSON.parse(text) as T;
    if (isCacheableGet) {
      freshGets.set(path, { ts: Date.now(), data });
    }
    return data;
  })();

  if (isCacheableGet) {
    inflightGets.set(path, run);
    run.finally(() => inflightGets.delete(path));
  }

  return run;
}

export interface Account {
  id: string;
  username: string;
  isAdmin: boolean;
  avatar: string | null;
}

export interface Profile {
  id: string;
  name: string;
  hasPin: boolean;
  isAdmin?: boolean;
  avatar?: string | null;
}

export interface HistoryItem extends MediaItem {
  watchedAt: string;
  completed: boolean;
}

export interface FamilyStatus {
  needsSetup: boolean;
  familyPinRequired: boolean;
  unlocked: boolean;
  profiles: Profile[];
}

export const api = {
  setupStatus: () => request<{ needsSetup: boolean; familyPinSet: boolean }>("/auth/setup-status"),
  familyStatus: () => request<FamilyStatus>("/auth/family-status"),
  familyUnlock: (pin: string) =>
    request<{ familyToken: string | null; profiles: Profile[] }>("/auth/family-unlock", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  familyLock: () => request<void>("/auth/family-lock", { method: "POST" }),
  selectProfile: (profileId: string, pin?: string) =>
    request<{ token: string; user: Account }>("/auth/select-profile", {
      method: "POST",
      body: JSON.stringify(pin ? { profileId, pin } : { profileId }),
    }),
  me: () => request<Account>("/auth/me"),
  updateMe: (data: { username?: string; avatar?: string | null }) =>
    request<Account & { token?: string }>("/auth/me", { method: "PATCH", body: JSON.stringify(data) }),
  profiles: () => request<{ max: number; profiles: Profile[] }>("/profiles"),
  updateProfile: (id: string, data: { avatar?: string | null }) =>
    request<Profile & { token?: string }>(`/profiles/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  libraries: () => request<Library[]>("/libraries").then((d) => setCached("libraries", d)),
  mediaItems: (
    params: { libraryId?: string; q?: string; genre?: string; sort?: string; order?: "asc" | "desc" } = {},
  ) => {
    const qs = new URLSearchParams();
    if (params.libraryId) qs.set("libraryId", params.libraryId);
    if (params.q) qs.set("q", params.q);
    if (params.genre) qs.set("genre", params.genre);
    if (params.sort) qs.set("sort", params.sort);
    if (params.order) qs.set("order", params.order);
    const query = qs.toString();
    return request<MediaItem[]>(`/media${query ? `?${query}` : ""}`).then((d) => {
      if (!params.q && !params.libraryId && !params.genre && params.sort === "addedAt") {
        setCached("allItems", d);
      }
      return d;
    });
  },
  mediaItem: (id: string) => request<MediaItem>(`/media/${id}`),
  personInfo: (name: string) =>
    request<{ name: string; photoUrl: string | null; description: string | null; bio: string | null; wikiUrl: string | null }>(
      `/people/info?name=${encodeURIComponent(name)}`,
    ),
  mediaByPerson: (name: string) => request<MediaItem[]>(`/media/by-person?name=${encodeURIComponent(name)}`),
  mediaTracks: (id: string) => request<MediaTracks>(`/media/${id}/tracks`),
  mediaEpisodes: (id: string) => request<EpisodesResponse>(`/media/${id}/episodes`),
  similar: (id: string) => request<MediaItem[]>(`/media/${id}/similar`),
  genres: () => request<{ genre: string; count: number }[]>("/media/genres"),
  randomItem: (genre?: string) => request<MediaItem>(`/media/random${genre ? `?genre=${genre}` : ""}`),
  recommended: () => request<MediaItem[]>("/media/recommended").then((d) => setCached("recommended", d)),
  seasonal: () =>
    request<{ season: { id: string; label: string } | null; items: MediaItem[] }>("/media/seasonal").then((d) =>
      setCached("seasonal", d),
    ),
  continueWatching: () =>
    request<MediaItem[]>("/media/continue-watching").then((d) => setCached("continueWatching", d)),
  watchHistory: () => request<HistoryItem[]>("/media/history").then((d) => setCached("watchHistory", d)),
  clearHistory: () =>
    request<void>("/media/history", { method: "DELETE" }).then(() => {
      setCached("watchHistory", []);
      setCached("continueWatching", []);
    }),
  collections: () => request<Collection[]>("/collections").then((d) => setCached("collections", d)),
  collection: (id: string) => request<Omit<Collection, "items"> & { items: MediaItem[] }>(`/collections/${id}`),
  updateProgress: (id: string, positionSec: number) =>
    request(`/media/${id}/progress`, { method: "PUT", body: JSON.stringify({ positionSec }) }),
  updateProgressKeepalive: (id: string, positionSec: number) => {
    const token = getToken();
    if (!token || !Number.isFinite(positionSec) || positionSec < 0) return;
    fetch(`/api/media/${id}/progress`, {
      method: "PUT",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ positionSec }),
    }).catch(() => {});
  },
  hideFromContinue: (id: string) => request<void>(`/media/${id}/continue-hide`, { method: "POST" }),
  clearProgress: (id: string) => request<void>(`/media/${id}/progress`, { method: "DELETE" }),
  statsOverview: () => request<StatsOverview>("/stats/overview"),
  settings: () => request<Settings>("/settings"),

  watchlist: () => request<MediaItem[]>("/watchlist").then((d) => setCached("watchlist", d)),
  myRatings: () => request<{ mediaItemId: string; value: number }[]>("/ratings"),
  rateItem: (id: string, value: 1 | -1) =>
    request<{ mediaItemId: string; value: number }>(`/ratings/${id}`, { method: "PUT", body: JSON.stringify({ value }) }),
  addToWatchlist: (id: string) => request(`/watchlist/${id}`, { method: "POST" }),
  removeFromWatchlist: (id: string) => request<void>(`/watchlist/${id}`, { method: "DELETE" }),

  rooms: () => request<RoomSummary[]>("/rooms"),
  createRoom: (mediaItemId: string) =>
    request<Room>("/rooms", { method: "POST", body: JSON.stringify({ mediaItemId }) }),
  closeRoom: (code: string) => request<{ ok: boolean }>(`/rooms/${code}`, { method: "DELETE" }),
  getRoom: (code: string) => request<RoomDetail>(`/rooms/${code}`),
  updateRoom: (code: string, positionSec: number, isPlaying: boolean) =>
    request<Room>(`/rooms/${code}`, { method: "PUT", body: JSON.stringify({ positionSec, isPlaying }) }),
  sendRoomMessage: (code: string, text: string) =>
    request<RoomMessage>(`/rooms/${code}/messages`, { method: "POST", body: JSON.stringify({ text }) }),
  sendRoomReaction: (code: string, kind: RoomReactionKind) =>
    request<RoomReaction>(`/rooms/${code}/reactions`, { method: "POST", body: JSON.stringify({ kind }) }),
  changeRoomMedia: (code: string, mediaItemId: string) =>
    request<Room & { mediaItem: MediaItem }>(`/rooms/${code}/media`, {
      method: "PATCH",
      body: JSON.stringify({ mediaItemId }),
    }),

  channels: () => request<Channel[]>("/channels").then((d) => setCached("channels", d)),
  channelNow: (slug: string) => request<ChannelNow>(`/channels/${slug}/now`),
  channelGuide: (slug: string, hours = 12) => request<GuideEntry[]>(`/channels/${slug}/guide?hours=${hours}`),

  playlists: () => request<Playlist[]>("/playlists").then((d) => setCached("playlists", d)),
  playlist: (id: string, scope?: "start" | "movies" | "series") => {
    const qs = scope && scope !== "start" ? `?scope=${encodeURIComponent(scope)}` : "";
    return request<Playlist & { items: MediaItem[] }>(`/playlists/${id}${qs}`);
  },

  youtubeList: () => request<YouTubeEntry[]>("/youtube").then((d) => setCached("youtubeList", d)),
  youtubePlaylistItems: (playlistId: string) =>
    request<{ title: string | null; channelName: string | null; items: YouTubePlaylistVideo[] }>(
      `/youtube/playlist-items/${encodeURIComponent(playlistId)}`,
    ),
  youtubeSponsorBlock: (videoId: string) =>
    request<{ segments: SponsorSegment[] }>(`/youtube/sponsorblock/${encodeURIComponent(videoId)}`),

  requests: () => request<MediaRequest[]>("/requests").then((d) => setCached("requests", d)),
  createRequest: (data: { kind: RequestKind; title: string; details?: string }) =>
    request<MediaRequest>("/requests", { method: "POST", body: JSON.stringify(data) }),
  deleteRequest: (id: string) => request<void>(`/requests/${id}`, { method: "DELETE" }),

  mediathekBrowse: () => request<MediathekBrowseResponse>("/entertain/mediathek/browse"),
  mediathekSearch: (params: { q?: string; topic?: string; channel?: string; source?: "public" | "all"; limit?: number }) => {
    const qs = new URLSearchParams({ q: params.q ?? "" });
    if (params.topic) qs.set("topic", params.topic);
    if (params.channel) qs.set("channel", params.channel);
    if (params.source) qs.set("source", params.source);
    if (params.limit) qs.set("limit", String(params.limit));
    return request<MediathekSearchResponse>(`/entertain/mediathek/search?${qs.toString()}`);
  },
  iptvSources: () => request<IptvSource[]>("/entertain/iptv").then((d) => setCached("iptvSources", d)),
  seedIptv: () => request<{ channels: number; error?: string }>("/entertain/iptv/seed-default", { method: "POST" }),
  iptvChannels: (params: { sourceId?: string; group?: string; q?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.sourceId) qs.set("sourceId", params.sourceId);
    if (params.group) qs.set("group", params.group);
    if (params.q) qs.set("q", params.q);
    const query = qs.toString();
    return request<IptvChannel[]>(`/entertain/iptv/channels${query ? `?${query}` : ""}`);
  },
};

export interface MediathekResult {
  id: string;
  title: string;
  topic: string | null;
  channel: string;
  description: string | null;
  durationSec: number | null;
  broadcastDate: string | null;
  websiteUrl: string | null;
  videoUrl: string;
  videoUrlLow: string | null;
}

export interface MediathekCategory {
  id: string;
  label: string;
  items: MediathekResult[];
}

export interface MediathekBrowseResponse {
  categories: MediathekCategory[];
  quicklinks: string[];
}

export interface MediathekSearchResponse {
  results: MediathekResult[];
  total: number;
}

export interface IptvSource {
  id: string;
  name: string;
  url: string;
  channelCount: number;
  lastImport: string | null;
}

export interface IptvChannel {
  id: string;
  sourceId: string;
  name: string;
  url: string;
  logoUrl: string | null;
  groupName: string | null;
  tvgId: string | null;
  order: number;
}

export type RequestKind = "MOVIE" | "SERIES" | "YOUTUBE" | "CHANNEL" | "OTHER";
export type RequestStatus = "OPEN" | "APPROVED" | "FULFILLED" | "DECLINED";

export interface MediaRequest {
  id: string;
  userId: string;
  kind: RequestKind;
  title: string;
  details: string | null;
  status: RequestStatus;
  adminNote: string | null;
  createdAt: string;
  updatedAt: string;
  user?: { id: string; username: string };
}

export type LibraryType = "MOVIES" | "SHOWS" | "PHOTOS";

export interface Library {
  id: string;
  name: string;
  path: string;
  type: LibraryType;
  _count: { items: number };
}

export interface MediaItem {
  id: string;
  title: string;
  durationSec: number | null;
  container: string | null;
  videoCodec: string | null;
  audioCodec?: string | null;
  width: number | null;
  height: number | null;
  sizeBytes: string | null;
  genre: string | null;
  overview: string | null;
  credits?: string | null;
  trailerUrl: string | null;
  cleanTitle?: string | null;
  originalTitle?: string | null;
  cast?: CastMember[];
  gallery?: string[];
  logoUrl?: string | null;
  imdbId?: string | null;
  tmdbId?: number | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  year?: number | null;
  rating?: number | null;
  rating_mine?: number | null;
  showName?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  libraryId: string;
  addedAt?: string;
  collectionId: string | null;
  collection?: { id: string; name: string } | null;
  progress: { positionSec: number }[];
}

export interface CastMember {
  id: number | null;
  name: string;
  character: string | null;
  profileUrl: string | null;
}

export interface AudioTrack {
  index: number;
  codec: string;
  language: string;
  title: string;
  channels: number;
}

export interface SubtitleTrack {
  id: string;
  label: string;
  language: string;
  source: "embedded" | "sidecar";
}

export interface MediaTracks {
  audio: AudioTrack[];
  subtitles: SubtitleTrack[];
}

export interface EpisodesResponse {
  showName: string | null;
  episodes: MediaItem[];
  nextEpisode: MediaItem | null;
}

export type QualityPreset = "original" | "1080p" | "720p" | "480p" | "360p";

export interface ProfilePrefs {
  defaultQuality: QualityPreset;
  autoNextEpisode: boolean;
}

const DEFAULT_PREFS: ProfilePrefs = {
  defaultQuality: "original",
  autoNextEpisode: true,
};

export function getProfilePrefs(): ProfilePrefs {
  const name = getSession()?.name || "default";
  try {
    const raw = localStorage.getItem(`movpot_prefs_${name}`);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function saveProfilePrefs(next: Partial<ProfilePrefs>): ProfilePrefs {
  const name = getSession()?.name || "default";
  const merged = { ...getProfilePrefs(), ...next };
  try {
    localStorage.setItem(`movpot_prefs_${name}`, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
  return merged;
}

export function getSavedVolume(): number {
  try {
    const raw = localStorage.getItem("movpot_vol");
    if (raw === null) return 1;
    const saved = Number(raw);
    return Number.isFinite(saved) && saved >= 0 && saved <= 1 ? saved : 1;
  } catch {
    return 1;
  }
}

export function saveVolume(v: number): void {
  try {
    localStorage.setItem("movpot_vol", String(v));
  } catch {
    // ignore storage errors
  }
}

export interface CollectionPreviewItem {
  id: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  logoUrl: string | null;
}

export interface Collection {
  id: string;
  name: string;
  _count?: { items: number };
  items?: CollectionPreviewItem[];
}

export type RoomReactionKind = "heart" | "flame" | "thumbsUp" | "sparkles" | "party";

export interface RoomParticipant {
  userId: string;
  name: string;
  avatar: string | null;
}

export interface RoomMessage {
  id: string;
  userId: string;
  author: string;
  avatar: string | null;
  text: string;
  system?: boolean;
  createdAt: number;
}

export interface RoomReaction {
  id: string;
  kind: RoomReactionKind;
  author: string;
  createdAt: number;
}

export interface Room {
  id: string;
  code: string;
  mediaItemId: string;
  hostUserId: string;
  positionSec: number;
  isPlaying: boolean;
  updatedAt?: string;
}

export interface RoomSummary extends Room {
  hostName: string;
  hostAvatar: string | null;
  participantCount: number;
  mediaItem: MediaItem;
}

export interface RoomDetail extends Room {
  hostName: string;
  hostAvatar: string | null;
  mediaItem: MediaItem;
  participants: RoomParticipant[];
  messages: RoomMessage[];
  reactions: RoomReaction[];
}

export interface StatsOverview {
  totals: {
    items: number;
    libraries: number;
    users: number;
    durationSec: number;
    sizeBytes: string;
  };
  byCodec: { codec: string; count: number }[];
  byResolution: { height: number | null; label: string; count: number }[];
  byLibrary: { libraryId: string; name: string; count: number }[];
  byGenre: { genre: string; count: number }[];
  mostWatched: { mediaItemId: string; title: string; watchCount: number }[];
}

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

export interface Settings {
  siteName: string;
  accentColor: string;
  themePreset: string;
  bgColor: string;
  surfaceColor: string;
  borderRadius: number;
  customCss: string;
  language: string;
  defaultQuality?: QualityPreset;
  enabledModules?: EnabledModules;
  allowRegistration: boolean;
  familyPinSet?: boolean;
  // Admin-only flags (synced with admin/src/api/client.ts; backend publicSettings returns these booleans).
  mcpTokenSet?: boolean;
  hwAccel?: "auto" | "nvenc" | "vaapi" | "qsv" | "videotoolbox" | "none";
  autoMetadata?: boolean;
  tmdbApiKeySet?: boolean;
  webhookUrlSet?: boolean;
}

export interface Channel {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  color: string;
  kind: "MIXED" | "MOVIES" | "SERIES" | "GENRE" | "SEASONAL";
  genres: string | null;
  seasonId: string | null;
  order: number;
  onAir: boolean;
}

interface ScheduleItem {
  id: string;
  title: string;
  durationSec: number | null;
  genre: string | null;
}

export interface ChannelNow {
  onAir: boolean;
  current: { item: ScheduleItem; positionSec: number; endsAt: string } | null;
  next: { item: ScheduleItem; startsAt: string } | null;
}

export interface GuideEntry {
  item: ScheduleItem;
  startsAt: string;
  endsAt: string;
}

export interface Playlist {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  color: string;
  terms: string;
  order: number;
}

export interface YouTubeEntry {
  id: string;
  kind: "VIDEO" | "PLAYLIST";
  youtubeId: string;
  title: string;
  channelName: string | null;
  thumbnailUrl: string | null;
  category: string | null;
  createdAt: string;
}

export interface YouTubePlaylistVideo {
  videoId: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
}

export interface SponsorSegment {
  start: number;
  end: number;
  category: string;
}
