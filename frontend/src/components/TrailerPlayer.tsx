import { ArrowLeft, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatPlaybackTime } from "../format";
import Skip10Icon from "./Skip10Icon";

// YT types live in YouTubePage.tsx (same global Window augmentation).
interface YTPlayerInstance {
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
  destroy: () => void;
  setPlaybackQuality?: (q: string) => void;
  unloadModule?: (m: string) => void;
}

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

/**
 * Our own trailer player: chromeless YouTube (nocookie, no controls/title/
 * branding) driven like the YouTube cinema player — movpot scrubber,
 * play/pause, ±10s, volume. No YouTube UI ever paints over the video.
 * Direct .mp4/.webm trailers use a plain <video> with the same chrome.
 */
export default function TrailerPlayer({
  youtubeId,
  directUrl,
  title,
  onClose,
}: {
  title?: string;
  youtubeId?: string | null;
  directUrl?: string | null;
  onClose: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  const hudTimer = useRef<number | undefined>(undefined);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [trailerError, setTrailerError] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedFrac, setBufferedFrac] = useState(0);
  const [muted, setMuted] = useState(true);
  const [volume, setVolume] = useState(1);

  const isYt = Boolean(youtubeId);

  useEffect(() => {
    if (!isYt || !hostRef.current) return;
    let poll: number | undefined;
    let destroyed = false;
    loadYouTubeIframeApi().then(() => {
      if (destroyed || !hostRef.current || !window.YT?.Player) return;
      playerRef.current?.destroy();
      hostRef.current.innerHTML = "";
      // YT.Player replaces the node it is handed — give it a fresh inner div
      // inside the permanent styled host (like YouTubePage cinema player).
      const mountNode = document.createElement("div");
      hostRef.current.appendChild(mountNode);
      playerRef.current = new window.YT.Player(mountNode, {
        host: "https://www.youtube-nocookie.com",
        videoId: youtubeId!,
        playerVars: {
          autoplay: 1,
          controls: 0,
          disablekb: 1,
          fs: 0,
          rel: 0,
          modestbranding: 1,
          iv_load_policy: 3,
          cc_load_policy: 0,
          hl: "de",
          vq: "hd1080",
          playsinline: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            const p = playerRef.current;
            if (!p) return;
            // Safari/Chrome block unmuted autoplay: start muted, the first
            // click on the stage unmutes (togglePlay). Buffering clears via
            // the PLAYING state, not here.
            p.mute();
            p.unloadModule?.("captions");
            p.unloadModule?.("cc");
            p.setPlaybackQuality?.("hd1080");
            p.playVideo();
            setMuted(true);
          },
          onError: () => {
            setBuffering(false);
            setTrailerError(true);
            setHudVisible(true);
          },
          onStateChange: (ev) => {
            if (ev.data === 1) {
              // YouTube picks a low quality for small frames; ask for HD and keep captions off.
              playerRef.current?.setPlaybackQuality?.("hd1080");
              playerRef.current?.unloadModule?.("captions");
              setPlaying(true);
              setBuffering(false);
            } else if (ev.data === 2) {
              setPlaying(false);
              setBuffering(false);
              setHudVisible(true);
            } else if (ev.data === 3 || ev.data === -1) {
              setBuffering(true);
            } else if (ev.data === 0) {
              // Ended: replay instead of leaving YouTube's end-screen painted.
              const p = playerRef.current;
              if (p) {
                p.seekTo(0, true);
                p.playVideo();
              }
            }
          },
        },
      });
      poll = window.setInterval(() => {
        const p = playerRef.current;
        if (!p || typeof p.getCurrentTime !== "function") return;
        setCurrentTime(p.getCurrentTime() || 0);
        const d = typeof p.getDuration === "function" ? p.getDuration() || 0 : 0;
        if (d > 0) setDuration(d);
        setBufferedFrac(typeof p.getVideoLoadedFraction === "function" ? p.getVideoLoadedFraction() || 0 : 0);
        const st = typeof p.getPlayerState === "function" ? p.getPlayerState() : 1;
        setPlaying(st === 1);
        if (st === 1) setBuffering(false);
        if (typeof p.isMuted === "function") setMuted(p.isMuted());
      }, 250);
    });
    return () => {
      destroyed = true;
      if (poll) window.clearInterval(poll);
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [youtubeId, isYt]);

  // Direct-file trailer: drive the same chrome off the <video> element.
  const syncVideo = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime || 0);
    if (Number.isFinite(v.duration) && v.duration > 0) setDuration(v.duration);
    if (v.buffered.length) {
      try {
        setBufferedFrac(v.buffered.end(v.buffered.length - 1) / Math.max(1, v.duration));
      } catch {
        /* ignore */
      }
    }
  }, []);

  useEffect(() => {
    if (isYt) return;
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => syncVideo();
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("loadedmetadata", onTime);
    v.addEventListener("progress", onTime);
    v.volume = volume;
    v.play().catch(() => {
      v.muted = true;
      setMuted(true);
      v.play().catch(() => {});
    });
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("loadedmetadata", onTime);
      v.removeEventListener("progress", onTime);
    };
  }, [isYt, syncVideo, volume]);

  const close = useCallback(() => {
    playerRef.current?.destroy();
    playerRef.current = null;
    onClose();
  }, [onClose]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("keydown", onKey);
    // The detail modal already locked body scroll — don't clobber its
    // saved overflow value on unmount.
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, [close]);

  function pokeHud() {
    setHudVisible(true);
    window.clearTimeout(hudTimer.current);
    hudTimer.current = window.setTimeout(() => {
      if (playing) setHudVisible(false);
    }, 2800);
  }

  function togglePlay() {
    if (isYt) {
      const p = playerRef.current;
      if (!p) return;
      if (playing) {
        p.pauseVideo();
      } else {
        // First click after muted autoplay: unmute + play (we are the
        // "sound on" gesture) instead of pausing a presumed-playing player.
        if (muted) {
          p.unMute();
          p.setVolume(Math.round(volume * 100));
          setMuted(false);
        }
        p.playVideo();
      }
    } else {
      const v = videoRef.current;
      if (!v) return;
      if (v.paused) void v.play().catch(() => {});
      else v.pause();
    }
    pokeHud();
  }

  function seekTo(sec: number) {
    const target = Math.max(0, Math.min(duration || sec, sec));
    if (isYt) playerRef.current?.seekTo(target, true);
    else if (videoRef.current) videoRef.current.currentTime = target;
    setCurrentTime(target);
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (isYt) {
      const p = playerRef.current;
      if (!p) return;
      if (next) p.mute();
      else {
        p.unMute();
        p.setVolume(Math.round(volume * 100));
      }
    } else if (videoRef.current) {
      videoRef.current.muted = next;
    }
    pokeHud();
  }

  function onVolume(v: number) {
    setVolume(v);
    setMuted(v === 0);
    if (isYt) {
      const p = playerRef.current;
      if (!p) return;
      if (v === 0) p.mute();
      else {
        p.unMute();
        p.setVolume(Math.round(v * 100));
      }
    } else if (videoRef.current) {
      videoRef.current.volume = v;
      videoRef.current.muted = v === 0;
    }
  }

  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufPct = Math.min(100, bufferedFrac * 100);

  return (
    <div className="player-page-root trailer-player-root">
      <div className="cinema-outer">
        <div
          className={`cinema-player ${hudVisible || !playing ? "hud-visible" : "hud-hidden"}`}
          onMouseMove={pokeHud}
          onMouseLeave={() => playing && setHudVisible(false)}
        >
          {isYt && (
            <div className="yt-cinema-iframe-wrap">
              <div ref={hostRef} className="yt-cinema-iframe-host" />
            </div>
          )}
          {!isYt && directUrl && (
            <video
              ref={videoRef}
              className="trailer-direct-video"
              src={directUrl}
              preload="auto"
              playsInline
              onPlay={() => {
                setPlaying(true);
                setBuffering(false);
              }}
              onPause={() => {
                setPlaying(false);
                setHudVisible(true);
              }}
              onWaiting={() => setBuffering(true)}
              onPlaying={() => setBuffering(false)}
              onError={close}
            />
          )}

          <div className="yt-cinema-click-layer" onClick={togglePlay} />

          <div className="cinema-hud-top" onClick={(e) => e.stopPropagation()}>
            <div className="cinema-top-left">
              <button type="button" className="cinema-back-btn" onClick={close} aria-label="Schließen">
                <ArrowLeft size={22} strokeWidth={2.2} />
              </button>
              <div className="cinema-top-title">
                <span className="cinema-top-name">{title ?? "Trailer"}</span>
                <span className="cinema-top-meta">Trailer</span>
              </div>
            </div>
          </div>

          {buffering && !trailerError && (
            <div className="cinema-center-indicator">
              <span className="cinema-loader" role="status" aria-label="Lädt" />
            </div>
          )}

          {trailerError && (
            <div className="mediathek-player-error cinema-player-error" onClick={(e) => e.stopPropagation()}>
              <div className="cinema-error-card">
                <h3>Trailer nicht verfügbar</h3>
                <p>Für diesen Titel konnte der Trailer leider nicht abgespielt werden.</p>
                <div className="cinema-error-actions">
                  <button type="button" className="cinema-error-primary" onClick={close}>
                    <ArrowLeft size={16} />
                    <span>Zurück</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="cinema-hud-bottom" onClick={(e) => e.stopPropagation()}>
            <div className="cinema-console">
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
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    e.stopPropagation();
                    seekTo(Math.max(0, Math.min(duration || Infinity, currentTime + (e.key === "ArrowRight" ? 5 : -5))));
                  }}
                  onClick={(e) => {
                    if (!scrubRef.current || !duration) return;
                    const rect = scrubRef.current.getBoundingClientRect();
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
                <span className="cinema-time-total">{formatPlaybackTime(duration)}</span>
              </div>

              <div className="cinema-controls-row">
                <div className="cinema-controls-left">
                  <div className="cinema-volume">
                    <button type="button" className="cinema-icon-btn" onClick={toggleMute} aria-label={muted ? "Ton an" : "Ton aus"}>
                      {muted || volume === 0 ? <VolumeX size={21} /> : <Volume2 size={21} />}
                    </button>
                    <div className="cinema-vol-reveal">
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : volume}
                        onChange={(e) => onVolume(Number(e.target.value))}
                        aria-label="Lautstärke"
                        className="cinema-vol-slider"
 style={{ "--p": `${Math.round((muted ? 0 : volume) * 100)}%` } as React.CSSProperties}
                      />
                    </div>
                  </div>
                </div>
                <div className="cinema-controls-center">
                  <div className="cinema-transport">
                    <button type="button" className="cinema-icon-btn" onClick={() => seekTo(currentTime - 10)} aria-label="-10 Sekunden">
                      <Skip10Icon dir="back" size={22} />
                    </button>
                    <button type="button" className="cinema-icon-btn cinema-transport-play" onClick={togglePlay} aria-label={playing ? "Pause" : "Abspielen"}>
                      {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />}
                    </button>
                    <button type="button" className="cinema-icon-btn" onClick={() => seekTo(currentTime + 10)} aria-label="+10 Sekunden">
                      <Skip10Icon dir="forward" size={22} />
                    </button>
                  </div>
                </div>
                <div className="cinema-controls-right" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
