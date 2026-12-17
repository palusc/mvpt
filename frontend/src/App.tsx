import { ComponentType, lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { getToken } from "./api/client";
import { PreviewModalProvider } from "./components/NetflixPreviewModal";
import OfflineIndicator from "./components/OfflineIndicator";
import { useTvMode } from "./hooks/useTvMode";
import { LanguageProvider } from "./i18n";
import LibraryPage from "./pages/LibraryPage";
import MediathekPage from "./pages/MediathekPage";
import TvPage from "./pages/TvPage";
import { DEFAULT_MODULES, SettingsContext, useSettings } from "./useSettings";
import { WatchlistProvider } from "./useWatchlist";

function isStaleChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /importing a module script failed|failed to fetch dynamically imported module|error loading dynamically imported module|chunkloaderror|loading chunk/i.test(
    msg,
  );
}

function tryChunkReload(): boolean {
  const key = "movpot_chunk_reload_at";
  try {
    const last = Number(sessionStorage.getItem(key) || "0");
    if (Date.now() - last < 15_000) return false;
    sessionStorage.setItem(key, String(Date.now()));
  } catch {
    // sessionStorage may be unavailable in restricted Safari iframes; still attempt one reload
  }
  window.location.reload();
  return true;
}

function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
) {
  return lazy(() =>
    factory().catch((err) => {
      if (isStaleChunkError(err) && tryChunkReload()) {
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }),
  );
}

const ChannelPlayerPage = lazyWithRetry(() => import("./pages/ChannelPlayerPage"));
const CollectionPage = lazyWithRetry(() => import("./pages/CollectionPage"));
const GuidePage = lazyWithRetry(() => import("./pages/GuidePage"));
const IptvPage = lazyWithRetry(() => import("./pages/IptvPage"));
const LiveTvPage = lazyWithRetry(() => import("./pages/LiveTvPage"));
const LoginPage = lazyWithRetry(() => import("./pages/LoginPage"));
const MySpacePage = lazyWithRetry(() => import("./pages/MySpacePage"));
const PlayerPage = lazyWithRetry(() => import("./pages/PlayerPage"));
const PlaylistDetailPage = lazyWithRetry(() => import("./pages/PlaylistDetailPage"));
const PhotosPage = lazyWithRetry(() => import("./pages/PhotosPage"));
const PlaylistsPage = lazyWithRetry(() => import("./pages/PlaylistsPage"));
const RoomPage = lazyWithRetry(() => import("./pages/RoomPage"));
const WatchlistPage = lazyWithRetry(() => import("./pages/WatchlistPage"));
const WatchPartyLobbyPage = lazyWithRetry(() => import("./pages/WatchPartyLobbyPage"));
const YouTubePage = lazyWithRetry(() => import("./pages/YouTubePage"));

function RequireAuth({ children }: { children: JSX.Element }) {
  if (!getToken()) return <Navigate to="/profiles" replace />;
  return children;
}

function RequireModule({ enabled, children }: { enabled: boolean; children: JSX.Element }) {
  if (!enabled) return <Navigate to="/" replace />;
  return <RequireAuth>{children}</RequireAuth>;
}

export default function App() {
  const settings = useSettings();
  const mods = { ...DEFAULT_MODULES, ...(settings.enabledModules ?? {}) };
  useTvMode();

  return (
    <SettingsContext.Provider value={settings}>
      <LanguageProvider serverDefault={settings.language}>
        <WatchlistProvider>
          <OfflineIndicator />
          <PreviewModalProvider>
            <Suspense fallback={<div style={{ minHeight: "100vh", background: "var(--bg)" }} />}>
              <Routes>
                <Route path="/profiles" element={<LoginPage settings={settings} />} />
                <Route path="/login" element={<Navigate to="/profiles" replace />} />
                <Route
                  path="/"
                  element={
                    <RequireModule enabled={true}>
                      <LibraryPage settings={settings} section="start" />
                    </RequireModule>
                  }
                />
                <Route
                  path="/movies"
                  element={
                    <RequireModule enabled={mods.movies}>
                      <LibraryPage settings={settings} section="movies" />
                    </RequireModule>
                  }
                />
                <Route
                  path="/series"
                  element={
                    <RequireModule enabled={mods.series}>
                      <LibraryPage settings={settings} section="series" />
                    </RequireModule>
                  }
                />
                <Route
                  path="/me"
                  element={
                    <RequireAuth>
                      <MySpacePage settings={settings} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/watch/:id"
                  element={
                    <RequireAuth>
                      <PlayerPage settings={settings} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/watchlist"
                  element={
                    <RequireModule enabled={mods.watchlist}>
                      <WatchlistPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/collections/:id"
                  element={
                    <RequireAuth>
                      <CollectionPage settings={settings} />
                    </RequireAuth>
                  }
                />
                <Route
                  path="/party"
                  element={
                    <RequireModule enabled={mods.watchParty}>
                      <WatchPartyLobbyPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/room/:code"
                  element={
                    <RequireModule enabled={mods.watchParty}>
                      <RoomPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/live"
                  element={
                    <RequireModule enabled={mods.liveTv}>
                      <LiveTvPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/live/:slug"
                  element={
                    <RequireModule enabled={mods.liveTv}>
                      <ChannelPlayerPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/playlists"
                  element={
                    <RequireModule enabled={mods.playlists}>
                      <PlaylistsPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/playlists/:id"
                  element={
                    <RequireModule enabled={mods.playlists}>
                      <PlaylistDetailPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/guide"
                  element={
                    <RequireModule enabled={mods.liveTv}>
                      <GuidePage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/youtube"
                  element={
                    <RequireModule enabled={mods.youtube}>
                      <YouTubePage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/photos"
                  element={
                    <RequireModule enabled={mods.photos}>
                      <PhotosPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/mediathek"
                  element={
                    <RequireModule enabled={mods.mediathek}>
                      <MediathekPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/iptv"
                  element={
                    <RequireModule enabled={mods.iptv}>
                      <IptvPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route
                  path="/tv"
                  element={
                    <RequireModule enabled={mods.liveTv || mods.iptv || mods.mediathek}>
                      <TvPage settings={settings} />
                    </RequireModule>
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </PreviewModalProvider>
        </WatchlistProvider>
      </LanguageProvider>
    </SettingsContext.Provider>
  );
}
