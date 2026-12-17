import {
  ArrowLeft,
  FastForward,
  Gauge,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  Play,
  PlaySquare,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  getCached,
  getSavedVolume,
  saveVolume,
  Settings,
  SponsorSegment,
  YouTubeEntry,
  YouTubePlaylistVideo,
} from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import Skip10Icon from "../components/Skip10Icon";
import TopNav from "../components/TopNav";
import { formatPlaybackTime } from "../format";
import { toggleFullscreen as toggleFullscreenEl, useFullscreen } from "../hooks/useFullscreen";
import { useI18n } from "../i18n";
import { useEnabledModules } from "../useSettings";

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement,
        opts: {
          host?: string;
          videoId?: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: () => void;
            onStateChange?: (e: { data: number }) => void;
            onError?: (e: { data: number }) => void;
          };
        },
      ) => YTPlayerInstance;
      PlayerState?: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  loadVideoById: (videoId: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getVideoLoadedFraction: () => number;
  getPlayerState: () => number;
  isMuted: () => boolean;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (vol: number) => void;
  mute: () => void;
  unMute: () => void;
  setPlaybackRate: (rate: number) => void;
  destroy: () => void;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    if (!existing) {
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.async = true;
      document.head.appendChild(s);
    }
  });
}

function ytHighResThumb(entry: YouTubeEntry): string | null {
  if (entry.kind === "VIDEO" && entry.youtubeId) {
    return `https://i.ytimg.com/vi/${entry.youtubeId}/maxresdefault.jpg`;
  }
  return entry.thumbnailUrl;
}

export default function YouTubePage({ settings }: { settings: Settings }) {
  const { t } = useI18n();
  const mods = useEnabledModules();
  const [entries, setEntries] = useState<YouTubeEntry[]>(() => getCached("youtubeList", []));
  const [loaded, setLoaded] = useState(() => getCached<YouTubeEntry[]>("youtubeList", []).length > 0);
  const [query, setQuery] = useState("");

  // Active full-viewport cinema player state
  const [activeEntry, setActiveEntry] = useState<YouTubeEntry | null>(null);
  const [playlistQueue, setPlaylistQueue] = useState<YouTubePlaylistVideo[]>([]);
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [activeVideoTitle, setActiveVideoTitle] = useState<string>("");

  const [segments, setSegments] = useState<SponsorSegment[]>([]);
  const [activeIntroSeg, setActiveIntroSeg] = useState<SponsorSegment | null>(null);
  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedFrac, setBufferedFrac] = useState(0);
  const [volume, setVolume] = useState(getSavedVolume);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [hudVisible, setHudVisible] = useState(true);
  const [openMenu, setOpenMenu] = useState<"none" | "speed" | "queue">("none");

  const stageRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(stageRef);
  const playerHostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const segmentsRef = useRef<SponsorSegment[]>([]);
  const lastAutoSkipKey = useRef("");
  const dismissedIntroKeys = useRef<Set<string>>(new Set());
  const hudTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  useEffect(() => {
    api
      .youtubeList()
      .then(setEntries)
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  // Lock body scroll while Cinema YouTube player is open
  useEffect(() => {
    if (!activeEntry) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [activeEntry]);

  const pokeHud = useCallback(() => {
    setHudVisible(true);
    window.clearTimeout(hudTimer.current);
    hudTimer.current = window.setTimeout(() => {
      if (playing && openMenu === "none") setHudVisible(false);
    }, 3000);
  }, [playing, openMenu]);

  async function openEntry(entry: YouTubeEntry) {
    setActiveEntry(entry);
    setPlaying(true);
    setBuffering(true);
    setCurrentTime(0);
    setDuration(0);
    setBufferedFrac(0);
    setActiveIntroSeg(null);
    setOpenMenu("none");
    setHudVisible(true);
    lastAutoSkipKey.current = "";
    dismissedIntroKeys.current.clear();

    if (entry.kind === "VIDEO") {
      setPlaylistQueue([]);
      setActiveVideoId(entry.youtubeId);
      setActiveVideoTitle(entry.title);
    } else {
      setPlaylistQueue([]);
      setActiveVideoId(null);
      setActiveVideoTitle(entry.title);
      try {
        const feed = await api.youtubePlaylistItems(entry.youtubeId);
        setPlaylistQueue(feed.items);
        if (feed.items[0]) {
          setActiveVideoId(feed.items[0].videoId);
          setActiveVideoTitle(feed.items[0].title);
        }
      } catch {
        setPlaylistQueue([]);
      }
    }
  }

  function closePlayer() {
    if (document.fullscreenElement && stageRef.current) toggleFullscreenEl(stageRef.current);
    setActiveEntry(null);
    setActiveVideoId(null);
    setActiveIntroSeg(null);
    setOpenMenu("none");
  }

  // Always fetch SponsorBlock segments silently in the background (Adblock ALWAYS ON)
  useEffect(() => {
    if (!activeVideoId) {
      setSegments([]);
      setActiveIntroSeg(null);
      return;
    }
    let cancelled = false;
    api
      .youtubeSponsorBlock(activeVideoId)
      .then((res) => {
        if (!cancelled) setSegments(res.segments ?? []);
      })
      .catch(() => {
        if (!cancelled) setSegments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeVideoId]);

  // Mount chromeless YouTube video inside our native Cinema Player shell
  useEffect(() => {
    if (!activeEntry || !playerHostRef.current) return;
    let destroyed = false;
    let pollTimer: number | undefined;

    loadYouTubeIframeApi().then(() => {
      if (destroyed || !playerHostRef.current || !window.YT?.Player) return;
      playerRef.current?.destroy();
      playerHostRef.current.innerHTML = "";
      const mountNode = document.createElement("div");
      playerHostRef.current.appendChild(mountNode);

      const playerVars: Record<string, string | number> = {
        autoplay: 1,
        controls: 0,
        disablekb: 1,
        fs: 0,
        rel: 0,
        modestbranding: 1,
        iv_load_policy: 3,
        playsinline: 1,
        origin: window.location.origin,
      };
      if (activeEntry.kind === "PLAYLIST" && !activeVideoId) {
        playerVars.listType = "playlist";
        playerVars.list = activeEntry.youtubeId;
      }

      playerRef.current = new window.YT.Player(mountNode, {
        host: "https://www.youtube-nocookie.com",
        videoId: activeVideoId ?? undefined,
        playerVars,
        events: {
          onReady: () => {
            const p = playerRef.current;
            if (!p) return;
            p.setVolume(Math.round((muted ? 0 : volume) * 100));
            if (muted) p.mute();
            else p.unMute();
            p.setPlaybackRate(speed);
            setBuffering(false);
          },
          onStateChange: (ev) => {
            // YT PlayerState: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering
            if (ev.data === 1) {
              setPlaying(true);
              setBuffering(false);
            } else if (ev.data === 2) {
              setPlaying(false);
              setBuffering(false);
              setHudVisible(true);
            } else if (ev.data === 3) {
              setBuffering(true);
            } else if (ev.data === 0) {
              setPlaying(false);
              if (playlistQueue.length > 0 && activeVideoId) {
                const idx = playlistQueue.findIndex((i) => i.videoId === activeVideoId);
                if (idx >= 0 && idx + 1 < playlistQueue.length) {
                  const next = playlistQueue[idx + 1];
                  setActiveVideoId(next.videoId);
                  setActiveVideoTitle(next.title);
                  dismissedIntroKeys.current.clear();
                  lastAutoSkipKey.current = "";
                }
              }
            }
          },
        },
      });

      pollTimer = window.setInterval(() => {
        const player = playerRef.current;
        if (!player || typeof player.getCurrentTime !== "function") return;
        const nowSec = player.getCurrentTime() || 0;
        const dur = player.getDuration?.() || 0;
        const loadedFrac = player.getVideoLoadedFraction?.() || 0;

        setCurrentTime(nowSec);
        if (dur > 0) setDuration(dur);
        setBufferedFrac(loadedFrac);

        const segs = segmentsRef.current;
        let matchingIntro: SponsorSegment | null = null;

        for (const seg of segs) {
          const isAd =
            seg.category === "sponsor" ||
            seg.category === "selfpromo" ||
            seg.category === "interaction";
          const isIntroLike =
            seg.category === "intro" ||
            seg.category === "outro" ||
            seg.category === "preview";

          if (nowSec >= seg.start && nowSec < seg.end - 0.5) {
            const key = `${activeVideoId}-${seg.category}-${seg.start}-${seg.end}`;
            if (isAd) {
              // Silent automatic ad/sponsor skip — ALWAYS ON
              if (lastAutoSkipKey.current !== key) {
                lastAutoSkipKey.current = key;
                player.seekTo(seg.end, true);
              }
              break;
            }
            if (isIntroLike && !dismissedIntroKeys.current.has(key)) {
              // Classic floating "Intro überspringen" button inside the video
              matchingIntro = seg;
            }
          }
        }
        setActiveIntroSeg(matchingIntro);
      }, 300);
    });

    return () => {
      destroyed = true;
      if (pollTimer) window.clearInterval(pollTimer);
      playerRef.current?.destroy();
      playerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEntry?.id, activeVideoId]);

  const togglePlay = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    if (playing) p.pauseVideo();
    else p.playVideo();
    pokeHud();
  }, [playing, pokeHud]);

  const seekTo = useCallback(
    (sec: number) => {
      const p = playerRef.current;
      if (!p) return;
      const clamped = Math.max(0, duration > 0 ? Math.min(duration, sec) : sec);
      p.seekTo(clamped, true);
      setCurrentTime(clamped);
      pokeHud();
    },
    [duration, pokeHud],
  );

  const handleSkipIntro = useCallback(() => {
    if (!activeIntroSeg || !playerRef.current) return;
    const key = `${activeVideoId}-${activeIntroSeg.category}-${activeIntroSeg.start}-${activeIntroSeg.end}`;
    dismissedIntroKeys.current.add(key);
    playerRef.current.seekTo(activeIntroSeg.end, true);
    setCurrentTime(activeIntroSeg.end);
    setActiveIntroSeg(null);
  }, [activeIntroSeg, activeVideoId]);

  // Keyboard shortcuts while player is active
  useEffect(() => {
    if (!activeEntry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") {
        closePlayer();
      } else if (e.code === "Space" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekTo(currentTime - 10);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekTo(currentTime + 10);
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        const nextMuted = !muted;
        setMuted(nextMuted);
        if (nextMuted) playerRef.current?.mute();
        else playerRef.current?.unMute();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeEntry, togglePlay, seekTo, currentTime, toggleFullscreen, muted]);

  // Filter & organize entries cleanly like Movies & Series shelves
  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        (e.channelName?.toLowerCase().includes(q) ?? false) ||
        (e.category?.toLowerCase().includes(q) ?? false),
    );
  }, [entries, query]);

  const featured = filteredEntries[0] ?? null;

  const shelves = useMemo(() => {
    const list: { title: string; items: YouTubeEntry[] }[] = [];
    const playlists = filteredEntries.filter((e) => e.kind === "PLAYLIST");
    const videos = filteredEntries.filter((e) => e.kind === "VIDEO");
    const byCategory = new Map<string, YouTubeEntry[]>();

    for (const e of filteredEntries) {
      if (e.category?.trim()) {
        const key = e.category.trim();
        const existing = byCategory.get(key) ?? [];
        existing.push(e);
        byCategory.set(key, existing);
      }
    }

    if (videos.length > 0) list.push({ title: "Videos", items: videos });
    if (playlists.length > 0) list.push({ title: "Playlists", items: playlists });
    for (const [cat, items] of byCategory) {
      if (items.length > 0) list.push({ title: cat, items });
    }
    if (list.length === 0 && filteredEntries.length > 0) {
      list.push({ title: "YouTube", items: filteredEntries });
    }
    return list;
  }, [filteredEntries]);

  const isLive = duration <= 0;
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 100;
  const bufPct = duration > 0 ? Math.min(100, bufferedFrac * 100) : 100;

  return (
    <div>
      {!activeEntry && (
        <TopNav siteName={settings.siteName} active="youtube" query={query} onQuery={setQuery} />
      )}

      {/* Full-Viewport Native movpot Cinema Player for YouTube */}
      {activeEntry && (
        <div className="player-page-root">
          <div className="cinema-outer">
            <div
              ref={stageRef}
              className={`cinema-player ${hudVisible || !playing ? "hud-visible" : "hud-hidden"}`}
              onMouseMove={pokeHud}
              onMouseLeave={() => playing && openMenu === "none" && setHudVisible(false)}
            >
              {/* Embedded YouTube Player (chromeless, scaled edge-to-edge) */}
              <div className="yt-cinema-iframe-wrap">
                <div ref={playerHostRef} className="yt-cinema-iframe-host" />
              </div>

              {/* Transparent interaction layer so clicks & double-clicks feel 100% native */}
              <div
                className="yt-cinema-click-layer"
                onClick={() => {
                  if (openMenu !== "none") {
                    setOpenMenu("none");
                    return;
                  }
                  togglePlay();
                }}
                onDoubleClick={toggleFullscreen}
              />

              {/* Top Icon-Only Back Arrow */}
              <div className="cinema-hud-top" onClick={(e) => e.stopPropagation()}>
                <div className="cinema-top-left">
                  <button
                    type="button"
                    className="cinema-back-btn"
                    title="Zurück"
                    aria-label="Zurück"
                    onClick={closePlayer}
                  >
                    <ArrowLeft size={22} strokeWidth={2.2} />
                  </button>
                </div>
              </div>

              {/* Center Buffering Spinner */}
              {buffering && (
                <div className="cinema-center-indicator">
                  <span className="cinema-loader" role="status" aria-label="Lädt" />
                </div>
              )}

              {/* Classic Floating "Intro überspringen" Button inside the video */}
              {activeIntroSeg && (
                <button
                  type="button"
                  className="cinema-skip-intro-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSkipIntro();
                  }}
                >
                  <FastForward size={16} />
                  <span>
                    {activeIntroSeg.category === "outro" ? "Abspann überspringen" : "Intro überspringen"}
                  </span>
                </button>
              )}

              {/* Signature movpot Floating Glass Console */}
              <div className="cinema-hud-bottom" onClick={(e) => e.stopPropagation()}>
                <div className="cinema-console">
                  <div className="cinema-scrub-row">
                    {isLive ? (
                      <div className="yt-live-bar">
                        <span className="yt-live-label">LIVE</span>
                        <div className="cinema-scrub-track" style={{ flex: 1 }}>
                          <div className="cinema-scrub-fill" style={{ width: "100%" }} />
                        </div>
                      </div>
                    ) : (
                      <>
                        <div
                          ref={scrubberRef}
                          className="cinema-scrubber"
                  role="slider"
                  tabIndex={0}
                  aria-label="Seek"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(duration || 0)}
                  aria-valuenow={Math.round(currentTime || 0)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    e.stopPropagation();
                    seekTo(Math.max(0, Math.min(duration || Infinity, currentTime + (e.key === "ArrowRight" ? 5 : -5))));
                  }}
                          onClick={(e) => {
                            if (!scrubberRef.current || !duration) return;
                            const rect = scrubberRef.current.getBoundingClientRect();
                            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                            seekTo(ratio * duration);
                          }}
                        >
                          <div className="cinema-scrub-track">
                            <div className="cinema-scrub-buf" style={{ width: `${bufPct}%` }} />
                            <div className="cinema-scrub-fill" style={{ width: `${pct}%` }} />
                            <div className="cinema-scrub-thumb" style={{ left: `${pct}%` }} />
                          </div>
                        </div>
                        <span className="cinema-time-toggle">-{formatPlaybackTime(Math.max(0, duration - currentTime))}</span>
                      </>
                    )}
                  </div>

                  <div className="cinema-controls-row">
                    <div className="cinema-controls-left">
                      <button
                        type="button"
                        className="cinema-icon-btn cinema-play-icon"
                        onClick={togglePlay}
                        title={playing ? "Pause" : t("play")}
                      >
                        {playing ? <Pause size={25} fill="currentColor" /> : <Play size={25} fill="currentColor" />}
                      </button>

                      {!isLive && (
                        <>
                          <button
                            type="button"
                            className="cinema-icon-btn"
                            onClick={() => seekTo(currentTime - 10)}
                            title="-10s"
                          >
                            <Skip10Icon dir="back" size={24} />
                          </button>
                          <button
                            type="button"
                            className="cinema-icon-btn"
                            onClick={() => seekTo(currentTime + 10)}
                            title="+10s"
                          >
                            <Skip10Icon dir="forward" size={24} />
                          </button>
                        </>
                      )}

                      <div className="cinema-volume">
                        <button
                          type="button"
                          className="cinema-icon-btn"
                          onClick={() => {
                            const nextMuted = !muted;
                            setMuted(nextMuted);
                            if (nextMuted) playerRef.current?.mute();
                            else {
                              playerRef.current?.unMute();
                              playerRef.current?.setVolume(Math.round(volume * 100));
                            }
                          }}
                          title={muted ? "Ton an" : "Stumm"}
                        >
                          {muted || volume === 0 ? <VolumeX size={21} /> : <Volume2 size={21} />}
                        </button>
                        <div className="cinema-vol-reveal">
                          <input
                            type="range"
                            className="cinema-vol-slider"
 style={{ "--p": `${Math.round((muted ? 0 : volume) * 100)}%` } as React.CSSProperties}
                            min={0}
                            max={1}
                            step={0.05}
                            value={muted ? 0 : volume}
                            onChange={(e) => {
                              const val = Number(e.target.value);
                              setVolume(val);
                              setMuted(val === 0);
                              saveVolume(val);
                              if (val === 0) {
                                playerRef.current?.mute();
                              } else {
                                playerRef.current?.unMute();
                                playerRef.current?.setVolume(Math.round(val * 100));
                              }
                            }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="cinema-controls-center">
                      <div className="cinema-center-title">
                        <span className="cinema-center-name">{activeVideoTitle || activeEntry.title}</span>
                        {activeEntry.channelName && (
                          <span className="cinema-center-sub">{activeEntry.channelName}</span>
                        )}
                      </div>
                    </div>

                    <div className="cinema-controls-right">
                      {/* In-Player Playlist Queue Drawer (same elegance as Episodes drawer) */}
                      {playlistQueue.length > 1 && (
                        <div className="cinema-popover-wrap">
                          <button
                            type="button"
                            className={`cinema-icon-btn${openMenu === "queue" ? " active" : ""}`}
                            onClick={() => setOpenMenu((m) => (m === "queue" ? "none" : "queue"))}
                            title={t("playlistQueue")}
                          >
                            <ListVideo size={20} />
                          </button>
                          {openMenu === "queue" && (
                            <div className="cinema-popover cinema-episodes-popover">
                              <div className="cinema-popover-title">
                                {activeEntry.title} ({playlistQueue.length})
                              </div>
                              <div className="cinema-ep-scroll">
                                {playlistQueue.map((vid, idx) => (
                                  <button
                                    key={vid.videoId}
                                    type="button"
                                    className={`cinema-ep-item${activeVideoId === vid.videoId ? " active" : ""}`}
                                    onClick={() => {
                                      setActiveVideoId(vid.videoId);
                                      setActiveVideoTitle(vid.title);
                                      dismissedIntroKeys.current.clear();
                                      lastAutoSkipKey.current = "";
                                      setOpenMenu("none");
                                    }}
                                  >
                                    <span className="cinema-ep-index">{idx + 1}</span>
                                    <div className="cinema-ep-info">
                                      <span className="cinema-ep-name">{vid.title}</span>
                                      {vid.channelName && <span className="cinema-ep-dur">{vid.channelName}</span>}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Speed Popover */}
                      {!isLive && (
                        <div className="cinema-popover-wrap">
                          <button
                            type="button"
                            className={`cinema-icon-btn${openMenu === "speed" ? " active" : ""}`}
                            onClick={() => setOpenMenu((m) => (m === "speed" ? "none" : "speed"))}
                            title="Geschwindigkeit"
                          >
                            <Gauge size={20} />
                          </button>
                          {openMenu === "speed" && (
                            <div className="cinema-popover cinema-speed-popover">
                              <div className="cinema-popover-title">Geschwindigkeit</div>
                              <div className="cinema-speed-track">
                                {SPEEDS.map((rate) => (
                                  <button
                                    key={rate}
                                    type="button"
                                    className={`cinema-speed-step${speed === rate ? " active" : ""}`}
                                    onClick={() => {
                                      setSpeed(rate);
                                      playerRef.current?.setPlaybackRate(rate);
                                    }}
                                  >
                                    <span className="cinema-speed-dot" />
                                    <span>{rate}×</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        className="cinema-icon-btn"
                        onClick={toggleFullscreen}
                        title={t("fullscreen")}
                      >
                        {isFullscreen ? <Minimize size={21} /> : <Maximize size={21} />}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cinema Browse View — Unified with Filme & Serien */}
      {loaded && entries.length === 0 ? (
        <EmptyBanner
          icon={PlaySquare}
          title={t("youtubeTitle")}
          text="Noch keine YouTube-Videos oder Playlists verfügbar. Reiche einfach einen Wunsch ein."
          ctaLabel={mods.requests ? "Anfrage senden" : undefined}
          ctaTo="/me?tab=requests&kind=YOUTUBE"
        />
      ) : (
        <>
          {/* Full-Bleed Cinema Hero Banner (matching Filme & Serien) */}
          {featured && !query && (
            <section className="hero yt-cinema-hero">
              <div className="hero-bg">
                {(ytHighResThumb(featured) || featured.thumbnailUrl) && (
                  <img
                    src={ytHighResThumb(featured) || featured.thumbnailUrl || ""}
                    alt={featured.title}
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const img = e.currentTarget as HTMLImageElement;
                      if (featured.thumbnailUrl && img.src !== featured.thumbnailUrl) {
                        img.src = featured.thumbnailUrl;
                      } else {
                        img.style.display = "none";
                      }
                    }}
                  />
                )}
              </div>
              <div className="hero-content">
                <h1 className="hero-title">{featured.title}</h1>
                <div className="hero-meta">
                  {[
                    featured.channelName,
                    featured.kind === "PLAYLIST" ? "Playlist" : "Video",
                    featured.category,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                <div className="hero-actions">
                  <button type="button" className="primary" onClick={() => openEntry(featured)}>
                    <Play size={18} fill="currentColor" />
                    <span>{t("play")}</span>
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Horizontal Cinema Shelves (same visual DNA as Filme & Serien) */}
          <div className="container" style={{ paddingTop: query ? 92 : 12 }}>
            {filteredEntries.length === 0 ? (
              <div className="party-empty">Keine passenden YouTube-Inhalte gefunden.</div>
            ) : (
              shelves.map((shelf) => (
                <section key={shelf.title} className="section">
                  <div className="section-head">
                    <h2>{shelf.title}</h2>
                  </div>
                  <div className="yt-shelf-grid">
                    {shelf.items.map((entry) => (
                      <div
                        key={entry.id}
                        className="card yt-cinema-card"
                        role="button"
                        tabIndex={0}
                        onClick={() => openEntry(entry)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openEntry(entry);
                          }
                        }}
                      >
                        <div className="yt-cinema-thumb">
                          {entry.thumbnailUrl ? (
                            <img
                              src={ytHighResThumb(entry) || entry.thumbnailUrl}
                              alt={entry.title}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                const img = e.currentTarget as HTMLImageElement;
                                if (entry.thumbnailUrl && img.src !== entry.thumbnailUrl) {
                                  img.src = entry.thumbnailUrl;
                                } else {
                                  img.style.display = "none";
                                }
                              }}
                            />
                          ) : (
                            <div className="yt-cinema-fallback">
                              <PlaySquare size={32} />
                            </div>
                          )}
                          <div className="yt-cinema-thumb-scrim" />
                          <span className="yt-cinema-play-circle" aria-hidden="true">
                            <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
                          </span>
                        </div>
                        <div className="yt-cinema-info">
                          <div className="yt-cinema-title">{entry.title}</div>
                          <div className="yt-cinema-meta">
                            {[
                              entry.channelName,
                              entry.kind === "PLAYLIST" ? "Playlist" : null,
                              entry.category,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
