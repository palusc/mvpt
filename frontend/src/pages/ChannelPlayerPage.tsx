import {
  ArrowLeft,
  CalendarDays,
  Maximize,
  Minimize,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, Channel, ChannelNow, getSavedVolume, getToken, saveVolume, Settings as AppSettings } from "../api/client";
import TopNav from "../components/TopNav";
import { formatClock } from "../format";
import { useFullscreen } from "../hooks/useFullscreen";
import { useI18n } from "../i18n";

const POLL_MS = 15_000;

export default function ChannelPlayerPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { slug } = useParams<{ slug: string }>();
  const [channel, setChannel] = useState<Channel | null>(null);
  const [now, setNow] = useState<ChannelNow | null>(null);
  const [useTranscode, setUseTranscode] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(stageRef);
  const videoRef = useRef<HTMLVideoElement>(null);
  const currentItemId = useRef<string | null>(null);
  const pendingSeekSec = useRef<number>(0);
  const hideTimer = useRef<number | undefined>(undefined);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [videoError, setVideoError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [volume, setVolume] = useState(getSavedVolume);
  const [muted, setMuted] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);

  useEffect(() => {
    if (!slug) return;
    api.channels().then((list) => setChannel(list.find((c) => c.slug === slug) ?? null)).catch(() => {});
  }, [slug]);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;

    async function refresh() {
      try {
        const data = await api.channelNow(slug!);
        if (cancelled) return;
        setNow(data);
        const newItemId = data.current?.item.id ?? null;
        if (newItemId && newItemId !== currentItemId.current) {
          currentItemId.current = newItemId;
          pendingSeekSec.current = data.current?.positionSec ?? 0;
          setUseTranscode(false);
        }
      } catch {
        // ignore transient poll failures
      }
    }

    void refresh();
    const interval = window.setInterval(() => void refresh(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [slug]);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) setHudVisible(false);
    }, 3200);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    revealHud();
  }, [revealHud]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === "Space" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === "m") {
        e.preventDefault();
        const v = videoRef.current;
        if (v) {
          v.muted = !v.muted;
          setMuted(v.muted);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, toggleFullscreen]);

  const token = getToken();
  const currentItem = now?.current?.item ?? null;

  const src = currentItem
    ? useTranscode
      ? `/api/channels/${slug}/stream?token=${encodeURIComponent(token ?? "")}&item=${encodeURIComponent(currentItem.id)}`
      : `/api/media/${currentItem.id}/stream?token=${encodeURIComponent(token ?? "")}`
    : "";

  if (channel && (!now?.onAir || !currentItem)) {
    return (
      <div>
        <TopNav siteName={settings.siteName} active="tv" />
        <div className="container" style={{ paddingTop: 24 }}>
          <p style={{ marginTop: 0 }}>
            <Link to="/tv" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none", color: "var(--text-dim)", fontSize: 13.5 }}>
              <ArrowLeft size={15} />
              <span>{t("backToLive")}</span>
            </Link>
          </p>
          <h2 style={{ color: channel.color, marginTop: 0 }}>{channel.name}</h2>
          <div className="empty-state">{t("offAirChannel")}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="player-page-root">
      <div className="cinema-outer">
        <div
          ref={stageRef}
          className={`cinema-player ${hudVisible || !playing ? "hud-visible" : "hud-hidden"}`}
          onMouseMove={revealHud}
          onMouseLeave={() => playing && setHudVisible(false)}
          onClick={togglePlay}
          onDoubleClick={toggleFullscreen}
        >
        {currentItem ? (
          <video
            key={`${currentItem.id}-${useTranscode ? "transcode" : "direct"}-${retryKey}`}
            ref={videoRef}
            className="cinema-video"
            autoPlay
            playsInline
            src={src}
            onLoadedMetadata={() => {
              const v = videoRef.current;
              if (!v) return;
              v.volume = volume;
              if (!useTranscode && pendingSeekSec.current > 0) {
                const duration = v.duration;
                const target =
                  Number.isFinite(duration) && duration > 2
                    ? Math.min(pendingSeekSec.current, duration - 1)
                    : pendingSeekSec.current;
                if (target > 0) v.currentTime = target;
              }
              v.play().catch(() => {
                v.muted = true;
                setMuted(true);
                v.play().catch(() => {});
              });
            }}
            onPlay={() => {
              setPlaying(true);
              setBuffering(false);
              setVideoError(false);
            }}
            onPause={() => {
              setPlaying(false);
              setHudVisible(true);
            }}
            onWaiting={() => setBuffering(true)}
            onCanPlay={() => setBuffering(false)}
            onError={() => {
              if (!useTranscode) setUseTranscode(true);
              else {
                setVideoError(true);
                setBuffering(false);
              }
            }}
            onEnded={() => {
              if (!slug) return;
              api.channelNow(slug).then((data) => {
                setNow(data);
                if (data.current) {
                  currentItemId.current = data.current.item.id;
                  pendingSeekSec.current = data.current.positionSec;
                  setUseTranscode(false);
                }
              });
            }}
          />
        ) : (
          <div className="cinema-center-indicator">
            <span className="cinema-loader" role="status" aria-label="Lädt" />
          </div>
        )}

        {/* Top Live TV HUD */}
        <div className="cinema-hud-top" onClick={(e) => e.stopPropagation()}>
          <div className="cinema-top-left">
            <button
              type="button"
              className="cinema-back-btn"
              title="Zurück"
              aria-label="Zurück"
              onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/tv"))}
            >
              <ArrowLeft size={22} strokeWidth={2.2} />
            </button>
            {channel && (
              <div className="cinema-title-stack">
                <div className="cinema-title-line">
                  <Radio size={17} style={{ color: channel.color, flexShrink: 0 }} />
                  <h1 className="cinema-title" style={{ color: channel.color }}>
                    {channel.name}
                  </h1>
                  <span className="live-tag" style={{ position: "static" }}>
                    <span className="live-pulse-ring" />
                    <span>{t("liveBadge")}</span>
                  </span>
                </div>
              </div>
            )}
          </div>
          <div className="cinema-top-right">
            <Link to="/guide" className="room-code-btn" style={{ textDecoration: "none" }}>
              <CalendarDays size={13} />
              <span>{t("programGuide")}</span>
            </Link>
          </div>
        </div>

        {/* Center Buffering */}
        {buffering && (
          <div className="cinema-center-indicator">
            <span className="cinema-loader" role="status" aria-label="Lädt" />
          </div>
        )}
        {videoError && (
          <div className="mediathek-player-error cinema-player-error" onClick={(e) => e.stopPropagation()}>
            <p>Datei konnte nicht abgespielt werden.</p>
            <button
              onClick={() => {
                setVideoError(false);
                setBuffering(true);
                setRetryKey((k) => k + 1);
              }}
            >
              <RefreshCw size={15} />
              <span>Erneut versuchen</span>
            </button>
          </div>
        )}

        {/* Bottom Live Controls HUD */}
        <div className="cinema-hud-bottom" onClick={(e) => e.stopPropagation()}>
          <div className="cinema-console">
            {currentItem && (
              <div className="cinema-live-info">
                <span>
                  {t("nowPlaying")}: <strong>{currentItem.title}</strong>
                </span>
                {now?.next && (
                  <span className="cinema-live-next">
                    {t("upNext")} {formatClock(now.next.startsAt)}: {now.next.item.title}
                  </span>
                )}
              </div>
            )}

            <div className="cinema-controls-row">
              <div className="cinema-controls-left">
                <button
                  type="button"
                  className="cinema-icon-btn cinema-play-icon"
                  onClick={togglePlay}
                  title={playing ? "Pause" : t("play")}
                >
                  {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
                </button>

                <div className="cinema-volume">
                  <button
                    type="button"
                    className="cinema-icon-btn"
                    onClick={() => {
                      const v = videoRef.current;
                      if (!v) return;
                      v.muted = !v.muted;
                      setMuted(v.muted);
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
                        saveVolume(val);
                        setMuted(val === 0);
                        if (videoRef.current) {
                          videoRef.current.volume = val;
                          videoRef.current.muted = val === 0;
                        }
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="cinema-controls-center" />

              <div className="cinema-controls-right">
                <button
                  type="button"
                  className="cinema-icon-btn"
                  onClick={() => {
                    pendingSeekSec.current = now?.current?.positionSec ?? 0;
                    setUseTranscode((v) => !v);
                  }}
                  title="Stream neu laden"
                >
                  <RefreshCw size={19} />
                </button>
                <button type="button" className="cinema-icon-btn" onClick={toggleFullscreen} title={t("fullscreen")}>
                  {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
                </button>
              </div>
            </div>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
