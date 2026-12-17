import {
  ArrowLeft,
  ExternalLink,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Tv,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Hls from "hls.js";
import { getSavedVolume, getToken, saveVolume } from "../api/client";
import { formatPlaybackTime } from "../format";
import { useFullscreen } from "../hooks/useFullscreen";

/**
 * Cinema-grade overlay player for external/HLS streams (Live TV / IPTV & Mediathek VOD).
 * Shares movpot's full-bleed dark-glass cinema HUD, auto-hiding controls,
 * keyboard shortcuts, and sleek error recovery with PlayerPage.
 */
export default function StreamPlayer({
  url,
  title,
  subtitle,
  live = false,
  onClose,
  fallbackUrl,
  onPrev,
  onNext,
}: {
  url: string;
  title?: ReactNode;
  subtitle?: ReactNode;
  live?: boolean;
  onClose: () => void;
  fallbackUrl?: string | null;
  /** Live TV zapping: previous / next channel. */
  onPrev?: () => void;
  onNext?: () => void;
  footer?: ReactNode;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  // Many IPTV hosts send no CORS headers: on a failed direct load we transparently retry through the server relay.
  const [viaProxy, setViaProxy] = useState(false);
  useEffect(() => setViaProxy(false), [url]);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volumeState, setVolumeState] = useState(getSavedVolume);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);

  const wrapRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(wrapRef);

  const pokeHud = useCallback(() => {
    setHudVisible(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setHudVisible(false);
      }
    }, 2600);
  }, []);

  useEffect(() => {
    pokeHud();
    return () => window.clearTimeout(hideTimer.current);
  }, [pokeHud, playing]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let networkRetries = 0;
    let mediaRecovered = false;
    let recoveryTimer: number | undefined;
    setBuffering(true);
    setError(null);

    const tryPlay = () => {
      if (cancelled) return;
      video.volume = getSavedVolume();
      video.play().catch(() => {
        if (cancelled) return;
        video.muted = true;
        setMuted(true);
        video.play().catch(() => {});
      });
    };
    const onVolumeChange = () => saveVolume(video.volume);
    video.addEventListener("volumechange", onVolumeChange);

    const fail = () => {
      if (cancelled) return;
      if (!viaProxy && /^https?:/i.test(url)) {
        setViaProxy(true);
        return;
      }
      {
        setBuffering(false);
        setError("Stream konnte nicht geladen werden.");
      }
    };

    const isHls = /\.m3u8(\?|$)/i.test(url);
    const srcUrl = viaProxy ? `/api/entertain/stream-proxy?u=${encodeURIComponent(url)}&token=${encodeURIComponent(getToken() ?? "")}` : url;

    if (!isHls) {
      video.src = srcUrl;
      video.addEventListener("error", fail, { once: true });
      tryPlay();
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = srcUrl;
      tryPlay();
    } else if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: live,
        maxBufferLength: 30,
      });
      hlsRef.current = hls;
      hls.loadSource(srcUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => tryPlay());
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (cancelled || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !viaProxy) {
          fail();
        } else if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
          networkRetries += 1;
          recoveryTimer = window.setTimeout(() => {
            if (!cancelled) hls.startLoad();
          }, 1000 * networkRetries);
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) {
          mediaRecovered = true;
          hls.recoverMediaError();
        } else {
          fail();
        }
      });
    } else {
      setBuffering(false);
      setError("Dieser Browser kann den Stream nicht abspielen.");
    }

    return () => {
      cancelled = true;
      if (recoveryTimer !== undefined) window.clearTimeout(recoveryTimer);
      video.removeEventListener("volumechange", onVolumeChange);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      video.pause();
      if (!isHls || video.canPlayType("application/vnd.apple.mpegurl")) {
        try {
          video.removeAttribute("src");
          video.load();
        } catch {
          /* ignore */
        }
      }
    };
  }, [url, live, retryKey, viaProxy]);

  const close = useCallback(() => {
    hlsRef.current?.destroy();
    hlsRef.current = null;
    onCloseRef.current();
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {
        if (!videoRef.current) return;
        v.muted = true;
        setMuted(true);
        v.play().catch(() => {});
      });
    } else {
      v.pause();
    }
    pokeHud();
  }, [pokeHud]);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
    pokeHud();
  }, [pokeHud]);

  const skipBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v || live || !Number.isFinite(v.duration) || v.duration <= 0) return;
      v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + delta));
      pokeHud();
    },
    [live, pokeHud],
  );

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") {
        close();
      } else if (e.key === " " || e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "m") {
        toggleMute();
      } else if (e.key.toLowerCase() === "f") {
        toggleFullscreen();
      } else if (onPrev && (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "ChannelUp")) {
        e.preventDefault();
        onPrev();
      } else if (onNext && (e.key === "ArrowDown" || e.key === "PageDown" || e.key === "ChannelDown")) {
        e.preventDefault();
        onNext();
      } else if (!live && e.key === "ArrowLeft") {
        e.preventDefault();
        skipBy(-10);
      } else if (!live && e.key === "ArrowRight") {
        e.preventDefault();
        skipBy(10);
      }
    }
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [close, togglePlay, toggleMute, toggleFullscreen, live, skipBy, onPrev, onNext]);

  function retry() {
    setError(null);
    setBuffering(true);
    setRetryKey((k) => k + 1);
  }

  function onVolume(val: number) {
    const v = videoRef.current;
    if (!v) return;
    v.volume = val;
    v.muted = val === 0;
    setMuted(val === 0);
    setVolumeState(val);
    pokeHud();
  }

  function seekClick(e: MouseEvent<HTMLDivElement>) {
    const v = videoRef.current;
    if (!v || !scrubRef.current || !Number.isFinite(v.duration) || v.duration <= 0) return;
    const rect = scrubRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    v.currentTime = ratio * v.duration;
    pokeHud();
  }

  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const showHud = hudVisible || !playing || Boolean(error);

  return (
    <div
      ref={wrapRef}
      className={`cinema-player stream-overlay-player${showHud ? " hud-visible" : " hud-hidden"}`}
      role="dialog"
      aria-modal="true"
      onMouseMove={pokeHud}
      onTouchStart={pokeHud}
    >
      {/* Top Cinema HUD — always interactive above error states */}
      <div className="cinema-hud-top" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="cinema-back-btn" onClick={close} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <div className="stream-hud-meta">
          <div className="stream-hud-title">{title}</div>
          {subtitle && <div className="stream-hud-sub">{subtitle}</div>}
        </div>
        <div className="stream-hud-right">
          {live && (
            <span className="stream-live-pill">
              <span className="live-pulse-ring" />
              <span>LIVE</span>
            </span>
          )}
          {fallbackUrl && (
            <a href={fallbackUrl} target="_blank" rel="noreferrer" className="stream-external-btn">
              <ExternalLink size={15} />
              <span>Extern</span>
            </a>
          )}
        </div>
      </div>

      {error ? (
        <div className="cinema-player-error">
          <div className="cinema-error-card">
            <Tv size={32} style={{ opacity: 0.72 }} />
            <h3>Stream nicht erreichbar</h3>
            <p>{error}</p>
            <div className="cinema-error-actions">
              <button type="button" className="primary" onClick={retry}>
                <RefreshCw size={15} />
                <span>Erneut versuchen</span>
              </button>
              {fallbackUrl && (
                <a href={fallbackUrl} target="_blank" rel="noreferrer" className="stream-external-btn">
                  <ExternalLink size={15} />
                  <span>Extern öffnen</span>
                </a>
              )}
              <button type="button" className="ghost" onClick={close}>
                <ArrowLeft size={15} />
                <span>Zurück</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            className="cinema-video"
            autoPlay
            playsInline
            onClick={togglePlay}
            onDoubleClick={toggleFullscreen}
            onPlay={() => {
              setPlaying(true);
              setBuffering(false);
            }}
            onPause={() => setPlaying(false)}
            onWaiting={() => setBuffering(true)}
            onCanPlay={() => setBuffering(false)}
            onPlaying={() => setBuffering(false)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration);
              setVolumeState(e.currentTarget.volume);
              setMuted(e.currentTarget.muted);
            }}
            onDurationChange={(e) => setDuration(e.currentTarget.duration)}
          />

          {buffering && (
            <div className="stream-buffer-overlay" aria-hidden="true">
              <span className="cinema-loader" role="status" aria-label="Lädt" />
            </div>
          )}

          <div className="cinema-hud-bottom" onClick={(e) => e.stopPropagation()}>
            <div className="cinema-console">
              {!live && duration > 0 && (
                <div className="cinema-scrub-row">
                  <span className="cinema-time-elapsed">{formatPlaybackTime(currentTime)}</span>
                  <div
                    ref={scrubRef}
                    className="cinema-scrubber"
                    role="slider"
                    tabIndex={0}
                    aria-label="Seek"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(duration || 0)}
                    aria-valuenow={Math.round(currentTime || 0)}
                    onClick={seekClick}
                    onKeyDown={(e) => {
                      const v = videoRef.current;
                      if (!v || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
                      e.preventDefault();
                      e.stopPropagation();
                      v.currentTime = Math.max(0, Math.min(v.duration || Infinity, v.currentTime + (e.key === "ArrowRight" ? 5 : -5)));
                      pokeHud();
                    }}
                  >
                    <div className="cinema-scrub-track">
                      <div className="cinema-scrub-fill" style={{ width: `${pct}%` }} />
                      <div className="cinema-scrub-thumb" style={{ left: `${pct}%` }} />
                    </div>
                  </div>
                  <span className="cinema-time-total">{formatPlaybackTime(duration)}</span>
                </div>
              )}
              <div className="cinema-controls-row">
                <div className="cinema-controls-left">
                  <div className="cinema-volume">
                    <button
                      type="button"
                      className="cinema-icon-btn"
                      onClick={toggleMute}
                      aria-label={muted ? "Ton an" : "Ton aus"}
                    >
                      {muted || volumeState === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
                    </button>
                    <div className="cinema-vol-reveal">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volumeState}
                        onChange={(e) => onVolume(Number(e.target.value))}
                        aria-label="Lautstärke"
                        className="cinema-vol-slider"
 style={{ "--p": `${Math.round((muted ? 0 : volumeState) * 100)}%` } as React.CSSProperties}
                      />
                    </div>
                  </div>
                </div>
                <div className="cinema-controls-center">
                  <div className="cinema-transport">
                    {live && onPrev && (
                      <button type="button" className="cinema-icon-btn" onClick={onPrev} aria-label="Vorheriger Sender" title="Vorheriger Sender (↑)">
                        <ChevronLeft size={22} />
                      </button>
                    )}
                    {!live && (
                      <button type="button" className="cinema-icon-btn" onClick={() => skipBy(-10)} aria-label="10 Sekunden zurück" title="10 Sek. zurück">
                        <RotateCcw size={19} />
                      </button>
                    )}
                    <button type="button" className="cinema-icon-btn cinema-transport-play" onClick={togglePlay} aria-label={playing ? "Pause" : "Abspielen"}>
                      {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />}
                    </button>
                    {!live && (
                      <button type="button" className="cinema-icon-btn" onClick={() => skipBy(10)} aria-label="10 Sekunden vor" title="10 Sek. vor">
                        <RotateCw size={19} />
                      </button>
                    )}
                    {live && onNext && (
                      <button type="button" className="cinema-icon-btn" onClick={onNext} aria-label="Nächster Sender" title="Nächster Sender (↓)">
                        <ChevronRight size={22} />
                      </button>
                    )}
                  </div>
                </div>
                <div className="cinema-controls-right">
                  <button
                    type="button"
                    className="cinema-icon-btn"
                    onClick={toggleFullscreen}
                    aria-label={isFullscreen ? "Vollbild beenden" : "Vollbild"}
                  >
                    {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
