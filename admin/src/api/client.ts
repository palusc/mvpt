const TOKEN_KEY = "movpot_admin_token";

let fallbackToken: string | null = null;

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? fallbackToken;
  } catch {
    return fallbackToken;
  }
}

export function setToken(token: string) {
  fallbackToken = token;
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearToken() {
  fallbackToken = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const fetchOpts: RequestInit = {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "movpot",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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
    // Stale/invalid token (e.g. after a server reset): drop it and go back to the login.
    clearToken();
    window.location.href = `${import.meta.env.PROD ? "/admin" : ""}/login`;
    throw new Error("Sitzung abgelaufen");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message =
      typeof body.error === "string" ? body.error : body.error ? JSON.stringify(body.error) : null;
    throw new Error(message ?? `Request failed: ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export interface AuthResponse {
  token: string;
  user: { id: string; username: string; isAdmin: boolean };
}

export interface ConfigImportResult {
  settingsUpdated: boolean;
  librariesImported: number;
  librariesSkipped: number;
  channelsImported: number;
  playlistsImported: number;
  youtubeImported?: number;
}

export const api = {
  setupStatus: () => request<{ needsSetup: boolean; familyPinSet: boolean }>("/auth/setup-status"),
  register: (data: {
    password: string;
    familyPassword?: string;
    siteName?: string;
    firstProfileName?: string;
  }) => request<AuthResponse>("/auth/register", { method: "POST", body: JSON.stringify(data) }),
  login: (password: string) =>
    request<AuthResponse>("/auth/admin-login", { method: "POST", body: JSON.stringify({ password }) }),
  changeAdminPassword: (currentPassword: string, newPassword: string) =>
    request<{ token: string }>("/auth/admin-password", {
      method: "PUT",
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  setFamilyPassword: (familyPassword: string | null) =>
    request<{ familyPinSet: boolean }>("/auth/family-password", {
      method: "PUT",
      body: JSON.stringify({ familyPassword }),
    }),

  statsOverview: () => request<StatsOverview>("/stats/overview"),

  libraries: () => request<Library[]>("/libraries"),
  browseDirectories: (dirPath?: string) =>
    request<DirectoryBrowseResult>(
      `/libraries/browse${dirPath ? `?path=${encodeURIComponent(dirPath)}` : ""}`,
    ),
  createLibrary: (data: { name: string; path: string; type: LibraryType }) =>
    request<Library>("/libraries", { method: "POST", body: JSON.stringify(data) }),
  scanLibrary: (id: string) => request<{ added: number; total: number }>(`/libraries/${id}/scan`, { method: "POST" }),
  fetchLibraryMetadata: (id: string) =>
    request<{ updated: number; total: number }>(`/libraries/${id}/fetch-metadata`, { method: "POST" }),
  deleteLibrary: (id: string) => request<void>(`/libraries/${id}`, { method: "DELETE" }),
  uploadLibraryFile: async (
    libraryId: string,
    file: File,
    onProgress?: (pct: number) => void,
    subdir?: string,
  ): Promise<{ filename: string; sizeBytes: number }> => {
    // 4 MB chunks stay well under reverse-proxy body limits (e.g. Cloud Run's 32 MB cap).
    const CHUNK_SIZE = 4 * 1024 * 1024;
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const uploadId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    const token = getToken();
    const url = `/api/libraries/${encodeURIComponent(libraryId)}/upload-chunk`;

    const sendChunk = (
      chunkIndex: number,
      offset: number,
      chunk: Blob,
    ): Promise<{ filename?: string; sizeBytes?: number }> =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", url);
        xhr.withCredentials = true;
        if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
        xhr.setRequestHeader("Content-Type", "application/octet-stream");
        xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
        if (subdir) xhr.setRequestHeader("X-Subdir", encodeURIComponent(subdir));
        xhr.setRequestHeader("X-Upload-Id", uploadId);
        xhr.setRequestHeader("X-Chunk-Index", String(chunkIndex));
        xhr.setRequestHeader("X-Total-Chunks", String(totalChunks));
        xhr.setRequestHeader("X-Chunk-Offset", String(offset));
        xhr.setRequestHeader("X-Total-Size", String(file.size));
        xhr.upload.onprogress = (ev) => {
          if (onProgress && file.size > 0) {
            const loadedInChunk = ev.lengthComputable ? Math.min(ev.loaded, chunk.size) : 0;
            const totalLoaded = offset + loadedInChunk;
            onProgress(Math.min(99, Math.round((totalLoaded / file.size) * 100)));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              resolve(JSON.parse(xhr.responseText));
            } catch {
              resolve({ filename: file.name, sizeBytes: file.size });
            }
          } else {
            let msg = `Upload fehlgeschlagen (${xhr.status})`;
            try {
              const body = JSON.parse(xhr.responseText);
              if (typeof body.error === "string") msg = body.error;
            } catch {
              // ignore non-JSON error body
            }
            const err = new Error(msg) as Error & { status?: number };
            err.status = xhr.status;
            reject(err);
          }
        };
        xhr.onerror = () => {
          const err = new Error("Netzwerkfehler beim Upload") as Error & { status?: number };
          err.status = 0;
          reject(err);
        };
        xhr.send(chunk);
      });

    try {
      let finalResult: { filename?: string; sizeBytes?: number } = {};
      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const offset = chunkIndex * CHUNK_SIZE;
        const end = Math.min(file.size, offset + CHUNK_SIZE);
        const chunk = file.slice(offset, end);

        let lastErr: unknown;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            finalResult = await sendChunk(chunkIndex, offset, chunk);
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            const status = (err as { status?: number })?.status ?? 0;
            const retryable = status === 0 || status === 502 || status === 503 || status === 504;
            if (!retryable || attempt === 2) throw err;
            await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
          }
        }
        if (lastErr) throw lastErr;
        if (onProgress && file.size > 0) {
          onProgress(Math.min(100, Math.round((end / file.size) * 100)));
        }
      }
      onProgress?.(100);
      return {
        filename: finalResult.filename ?? file.name,
        sizeBytes: finalResult.sizeBytes ?? file.size,
      };
    } catch (err) {
      fetch(`/api/libraries/${encodeURIComponent(libraryId)}/upload-chunk/${encodeURIComponent(uploadId)}`, {
        method: "DELETE",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }).catch(() => {});
      throw err;
    }
  },

  mediaItems: (libraryId?: string) => request<MediaItem[]>(`/media${libraryId ? `?libraryId=${libraryId}` : ""}`),
  updateMediaItem: (
    id: string,
    data: {
      title?: string;
      genre?: string | null;
      overview?: string | null;
      trailerUrl?: string | null;
      posterUrl?: string | null;
      year?: number | null;
      rating?: number | null;
    },
  ) => request<MediaItem>(`/media/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  fetchMediaMetadata: (id: string) =>
    request<{ matched: boolean; item: MediaItem }>(`/media/${id}/fetch-metadata`, { method: "POST" }),
  uploadSubtitle: (id: string, data: { language: string; format: "srt" | "vtt"; content: string }) =>
    request<{ fileName: string }>(`/media/${id}/subtitles`, { method: "POST", body: JSON.stringify(data) }),
  deleteMediaItem: (id: string) => request<void>(`/media/${id}`, { method: "DELETE" }),

  users: () => request<User[]>("/users"),
  createUser: (data: { username: string; avatar?: string | null }) =>
    request<User>("/users", { method: "POST", body: JSON.stringify(data) }),
  updateUser: (id: string, data: { username?: string; avatar?: string | null; clearPin?: boolean }) =>
    request<User>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteUser: (id: string) => request<void>(`/users/${id}`, { method: "DELETE" }),

  settings: () => request<Settings>("/settings"),
  settingsAdminMeta: () =>
    request<{
      webhookUrl: string;
      tmdbApiKeySet: boolean;
      hwAccelDetected: string[];
      familyPinSet: boolean;
      familyPinEnvManaged: boolean;
      adminPasswordEnvManaged: boolean;
    }>("/settings/admin-meta"),
  updateSettings: (
    data: Partial<Settings> & { tmdbApiKey?: string; webhookUrl?: string },
  ) => request<Settings>("/settings", { method: "PUT", body: JSON.stringify(data) }),

  exportConfig: async (includeKeys = false): Promise<{ blob: Blob; filename: string }> => {
    const token = getToken();
    const res = await fetch(`/api/config/export${includeKeys ? "?keys=1" : ""}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(typeof body.error === "string" ? body.error : `Export fehlgeschlagen (${res.status})`);
    }
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match?.[1] ?? "movpot-config.mvpt";
    return { blob: await res.blob(), filename };
  },
  importConfig: (config: unknown, mode: "merge" | "replace" = "merge") =>
    request<ConfigImportResult>("/config/import", {
      method: "POST",
      body: JSON.stringify({ mode, config }),
    }),

  collections: () => request<Collection[]>("/collections"),
  renameCollection: (id: string, name: string) =>
    request<Collection>(`/collections/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),

  channels: () => request<Channel[]>("/channels"),
  createChannel: (data: ChannelInput) => request<Channel>("/channels", { method: "POST", body: JSON.stringify(data) }),
  updateChannel: (id: string, data: Partial<ChannelInput>) =>
    request<Channel>(`/channels/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteChannel: (id: string) => request<void>(`/channels/${id}`, { method: "DELETE" }),

  playlists: () => request<Playlist[]>("/playlists"),
  createPlaylist: (data: PlaylistInput) =>
    request<Playlist>("/playlists", { method: "POST", body: JSON.stringify(data) }),
  updatePlaylist: (id: string, data: Partial<PlaylistInput>) =>
    request<Playlist>(`/playlists/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deletePlaylist: (id: string) => request<void>(`/playlists/${id}`, { method: "DELETE" }),

  youtubeList: () => request<YouTubeEntry[]>("/youtube"),
  youtubeAdd: (data: { url: string; mode?: "auto" | "video" | "playlist"; title?: string; category?: string }) =>
    request<YouTubeEntry>("/youtube", { method: "POST", body: JSON.stringify(data) }),
  youtubeDelete: (id: string) => request<void>(`/youtube/${id}`, { method: "DELETE" }),

  mcpToken: () => request<{ token: string | null; enabled: boolean }>("/mcp/token"),
  mcpRotateToken: () => request<{ token: string; enabled: boolean }>("/mcp/token/rotate", { method: "POST" }),
  mcpRevokeToken: () => request<{ token: null; enabled: boolean }>("/mcp/token", { method: "DELETE" }),
  mcpRpc: (method: string, params: Record<string, unknown> = {}) =>
    request<{ jsonrpc: string; id: number; result?: unknown; error?: { code: number; message: string } }>("/mcp", {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    }),

  requests: () => request<MediaRequest[]>("/requests"),
  updateRequest: (id: string, data: { status?: RequestStatus; adminNote?: string | null }) =>
    request<MediaRequest>(`/requests/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteRequest: (id: string) => request<void>(`/requests/${id}`, { method: "DELETE" }),

  optimizerCapabilities: () => request<OptimizerCapabilities>("/optimizer/capabilities"),
  optimizerStatus: () => request<OptimizerState>("/optimizer/status"),
  optimizerAnalyze: (preset: OptimizerPresetId, libraryId?: string) =>
    request<LibraryAnalysis>(
      `/optimizer/analyze?preset=${encodeURIComponent(preset)}${libraryId ? `&libraryId=${encodeURIComponent(libraryId)}` : ""}`,
    ),
  optimizerStart: (data: {
    mediaItemIds: string[];
    preset: OptimizerPresetId;
    maxResolution?: MaxResolution;
    keepOriginal?: boolean;
    minSavingsPercent?: number;
    targetVmaf?: number;
  }) =>
    request<{ queued: number; skippedDuplicates: number; state: OptimizerState }>("/optimizer/start", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  optimizerCancel: () => request<{ ok: boolean; state: OptimizerState }>("/optimizer/cancel", { method: "POST" }),

  iptvSources: () => request<IptvSource[]>("/entertain/iptv"),
  iptvSuggested: () => request<{ name: string; url: string; note: string }>("/entertain/iptv/suggested"),
  iptvAddSource: (data: { name: string; url: string }) =>
    request<{ id: string; name: string; channelCount: number }>("/entertain/iptv", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  iptvReimport: (id: string) =>
    request<{ channelCount: number }>(`/entertain/iptv/${id}/reimport`, { method: "POST" }),
  iptvDeleteSource: (id: string) => request<void>(`/entertain/iptv/${id}`, { method: "DELETE" }),
  iptvChannels: (params: { sourceId?: string; q?: string; group?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.sourceId) qs.set("sourceId", params.sourceId);
    if (params.q) qs.set("q", params.q);
    if (params.group) qs.set("group", params.group);
    const query = qs.toString();
    return request<IptvChannel[]>(`/entertain/iptv/channels${query ? `?${query}` : ""}`);
  },
};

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

export type OptimizerPresetId = "h264_hq" | "hevc_hq" | "av1_hq" | "remux_mp4" | "vmaf_target";
export type MaxResolution = "original" | "1080p" | "720p";

export interface OptimizerPresetInfo {
  id: OptimizerPresetId;
  name: string;
  codecLabel: string;
  description: string;
  available: boolean;
  recommended: boolean;
  typicalSavings: string;
}

export interface OptimizerCapabilities {
  ffmpegAvailable: boolean;
  vmafAvailable?: boolean;
  ffprobeAvailable: boolean;
  inDocker: boolean;
  cpuCount: number;
  threads: number;
  mediaRoot: string | null;
  presets: OptimizerPresetInfo[];
}

export interface AnalyzedMediaItem {
  id: string;
  title: string;
  libraryId: string;
  libraryName: string;
  fileName: string;
  container: string | null;
  videoCodec: string | null;
  audioCodec: string | null;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  sizeBytes: number;
  bitrateMbps: number | null;
  estimatedSavingsBytes: number;
  estimatedSavingsPct: number;
  status: "recommended" | "optimal" | "missing" | "readonly";
  reason: string;
}

export interface LibraryAnalysis {
  totalItems: number;
  totalSizeBytes: number;
  estimatedSavingsBytes: number;
  recommendedCount: number;
  optimalCount: number;
  readonlyCount: number;
  items: AnalyzedMediaItem[];
}

export interface OptimizerJob {
  id: string;
  mediaItemId: string;
  title: string;
  preset: OptimizerPresetId;
  targetVmaf: number | null;
  profileCodec: "av1" | "hevc" | null;
  maxResolution: MaxResolution;
  keepOriginal: boolean;
  minSavingsPercent: number;
  status: "queued" | "running" | "done" | "skipped" | "failed" | "cancelled";
  progressPct: number;
  speed: string | null;
  etaSec: number | null;
  originalBytes: number;
  newBytes: number | null;
  savedBytes: number;
  message: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface OptimizerState {
  running: boolean;
  activeJob: OptimizerJob | null;
  queue: OptimizerJob[];
  history: OptimizerJob[];
  totalSavedBytes: number;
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

export interface ChannelInput {
  name: string;
  description?: string | null;
  color?: string;
  kind: "MIXED" | "MOVIES" | "SERIES" | "GENRE" | "SEASONAL";
  genres?: string | null;
  seasonId?: string | null;
  order?: number;
}

// API return shape synced with frontend/src/api/client.ts; ChannelInput above is the write payload.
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

export interface PlaylistInput {
  name: string;
  description?: string | null;
  color?: string;
  terms: string;
  order?: number;
}

// API return shape synced with frontend/src/api/client.ts; PlaylistInput above is the write payload.
export interface Playlist {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  color: string;
  terms: string;
  order: number;
}

export interface Collection {
  id: string;
  name: string;
  _count?: { items: number };
}

export type LibraryType = "MOVIES" | "SHOWS" | "PHOTOS";

export interface Library {
  id: string;
  name: string;
  path: string;
  type: LibraryType;
  _count: { items: number };
}

export interface CastMember {
  id: number | null;
  name: string;
  character: string | null;
  profileUrl: string | null;
}

// Superset synced with frontend/src/api/client.ts (manual sync until a @movpot/shared package exists).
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
  showName?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  libraryId: string;
  addedAt?: string;
  collectionId: string | null;
  collection?: { id: string; name: string } | null;
  progress: { positionSec: number }[];
}

export interface User {
  id: string;
  username: string;
  avatar?: string | null;
  hasPin?: boolean;
  isAdmin: boolean;
  isProfile: boolean;
  createdAt: string;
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

export type QualityPreset = "original" | "1080p" | "720p" | "480p" | "360p";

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
  mcpTokenSet?: boolean;
  hwAccel?: "auto" | "nvenc" | "vaapi" | "qsv" | "videotoolbox" | "none";
  autoMetadata?: boolean;
  tmdbApiKeySet?: boolean;
  webhookUrlSet?: boolean;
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

export interface DirectoryBrowseResult {
  current: string;
  parent: string | null;
  mediaRoot: string | null;
  directories: { name: string; path: string }[];
  videoCount: number;
}
