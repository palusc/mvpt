import {
  ArrowLeft,
  Captions,
  Check,
  FastForward,
  Gauge,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  api,
  EpisodesResponse,
  getProfilePrefs,
  getSavedVolume,
  getToken,
  saveVolume,
  MediaItem,
  MediaTracks,
  QualityPreset,
  Settings as AppSettings,
} from "../api/client";
import { coverGradient, episodeCode, itemPosterSrc } from "../components/MediaCard";
import PlayerCenterControls from "../components/PlayerCenterControls";
import { audioNeedsTranscode, formatDuration, formatPlaybackTime } from "../format";
import { useI18n } from "../i18n";
import { useFullscreen } from "../hooks/useFullscreen";
import { useEnabledModules } from "../useSettings";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function PlayerPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const mods = useEnabledModules();
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const startFromBeginning = searchParams.get("restart") === "1";
  const navigate = useNavigate();
  const prefs = useMemo(() => getProfilePrefs(), []);

  // Admin-configured optimal quality from System Settings (never exposed as manual picker to viewer)
  const adminQuality: QualityPreset = settings.defaultQuality ?? "original";

  const [item, setItem] = useState<MediaItem | null>(null);
  const [tracks, setTracks] = useState<MediaTracks>({ audio: [], subtitles: [] });
  const [episodesData, setEpisodesData] = useState<EpisodesResponse>({
    showName: null,
    episodes: [],
    nextEpisode: null,
  });
  const [similar, setSimilar] = useState<MediaItem[]>([]);

  // Playback state
  const [audioIndex, setAudioIndex] = useState<number>(0);
  const [subtitleId, setSubtitleId] = useState<string>("off");
  const [speed, setSpeed] = useState<number>(1);
  const [forceTranscode, setForceTranscode] = useState(false);
  const [transcodeOffset, setTranscodeOffset] = useState(0);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  // Beim Springen im Transcoding-Modus: Standbild der Zielstelle, bis der neue Stream läuft.
  const [seekPosterSec, setSeekPosterSec] = useState<number | null>(null);
  const [videoError, setVideoError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [ended, setEnded] = useState(false);
  const [showPauseCard, setShowPauseCard] = useState(false);

  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(getSavedVolume);
  const [muted, setMuted] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [openMenu, setOpenMenu] = useState<"none" | "audioSub" | "episodes" | "speed">("none");
  const [hoverTime, setHoverTime] = useState<{ x: number; width: number; sec: number } | null>(null);
  const [previewCanvasReady, setPreviewCanvasReady] = useState(false);
  const [centerFlash, setCenterFlash] = useState<"play" | "pause" | "back" | "fwd" | null>(null);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const [introSkipped, setIntroSkipped] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(stageRef);
  const videoRef = useRef<HTMLVideoElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewReadyRef = useRef(false);
  const previewPendingSec = useRef<number | null>(null);
  const previewSeeking = useRef(false);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const hudTimer = useRef<number | undefined>(undefined);
  const pauseCardTimer = useRef<number | undefined>(undefined);
  const flashTimer = useRef<number | undefined>(undefined);
  const initialSeekApplied = useRef(false);
  const lastSavedRef = useRef(0);
  const currentSecRef = useRef(0);

  const activeAudioCodec = tracks.audio.find((a) => a.index === audioIndex)?.codec ?? (audioIndex === 0 ? item?.audioCodec : null);
  const useTranscode = forceTranscode || adminQuality !== "original" || audioIndex > 0 || audioNeedsTranscode(activeAudioCodec);

  // Lock body scroll while inside the Cinema Player (true edge-to-edge viewport)
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Load media item + tracks + episodes + recommendations for post-play
  useEffect(() => {
    if (!id) return;
    initialSeekApplied.current = false;
    previewReadyRef.current = false;
    setPreviewCanvasReady(false);
    setForceTranscode(false);
    setAudioIndex(0);
    setSubtitleId("off");
    setTranscodeOffset(0);
    setCurrentTime(0);
    setDuration(0);
    setEnded(false);
    setShowPauseCard(false);
    setNextCountdown(null);
    setIntroSkipped(false);
    setOpenMenu("none");

    api.mediaItem(id).then((loaded) => {
      setItem(loaded);
      if (loaded.durationSec) setDuration(loaded.durationSec);
      const resumePos = startFromBeginning ? 0 : (loaded.progress?.[0]?.positionSec ?? 0);
      if (resumePos > 1 && audioNeedsTranscode(loaded.audioCodec)) setTranscodeOffset(resumePos);
      if (resumePos > 1) {
        setCurrentTime(resumePos);
        currentSecRef.current = resumePos;
      } else {
        setCurrentTime(0);
        currentSecRef.current = 0;
      }
      api
        .similar(id)
        .then(async (sim) => {
          if (sim.length > 0) {
            setSimilar(sim.slice(0, 4));
          } else {
            const libItems = await api.mediaItems({ libraryId: loaded.libraryId, sort: "addedAt", order: "desc" });
            setSimilar(libItems.filter((x) => x.id !== id).slice(0, 4));
          }
        })
        .catch(() => {});
    });
    api.mediaTracks(id).then(setTracks).catch(() => setTracks({ audio: [], subtitles: [] }));
    api
      .mediaEpisodes(id)
      .then(setEpisodesData)
      .catch(() => setEpisodesData({ showName: null, episodes: [], nextEpisode: null }));
  }, [id]);

  // Save progress reliably
  const persistProgress = useCallback(
    (sec: number, keepalive = false) => {
      if (!id || !Number.isFinite(sec) || sec < 1) return;
      if (Math.abs(sec - lastSavedRef.current) < 1 && !keepalive) return;
      lastSavedRef.current = sec;
      if (keepalive) {
        api.updateProgressKeepalive(id, sec);
      } else {
        api.updateProgress(id, sec).catch(() => {});
      }
    },
    [id],
  );

  useEffect(() => {
    if (!id) return;
    const interval = window.setInterval(() => {
      if (playing && currentSecRef.current >= 1) {
        persistProgress(currentSecRef.current);
      }
    }, 5000);
    const onUnload = () => {
      if (currentSecRef.current >= 1) persistProgress(currentSecRef.current, true);
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("beforeunload", onUnload);
      if (currentSecRef.current >= 1) persistProgress(currentSecRef.current, true);
    };
  }, [id, playing, persistProgress]);

  // Auto-hide HUD while playing
  const pokeHud = useCallback(() => {
    setHudVisible(true);
    setShowPauseCard(false);
    window.clearTimeout(hudTimer.current);
    window.clearTimeout(pauseCardTimer.current);
    hudTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && openMenu === "none") {
        setHudVisible(false);
      }
    }, 2800);
    if (videoRef.current && videoRef.current.paused && !ended && openMenu === "none") {
      pauseCardTimer.current = window.setTimeout(() => {
        if (videoRef.current && videoRef.current.paused && openMenu === "none") {
          setShowPauseCard(true);
        }
      }, 3200);
    }
  }, [openMenu, ended]);

  useEffect(() => {
    window.clearTimeout(pauseCardTimer.current);
    if (playing) {
      setShowPauseCard(false);
      pokeHud();
    } else if (!ended) {
      setHudVisible(true);
      window.clearTimeout(hudTimer.current);
      if (openMenu === "none" && !buffering) {
        pauseCardTimer.current = window.setTimeout(() => {
          setShowPauseCard(true);
        }, 3200);
      }
    }
    return () => window.clearTimeout(pauseCardTimer.current);
  }, [playing, openMenu, ended, buffering, pokeHud]);

  // Sync volume & playback rate to video element
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = muted ? 0 : volume;
    v.muted = muted;
  }, [volume, muted]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed]);

  // Sync subtitle textTrack visibility
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const list = v.textTracks;
    for (let i = 0; i < list.length; i++) {
      list[i].mode = list[i].id === subtitleId ? "showing" : "hidden";
    }
  }, [subtitleId, tracks.subtitles]);

  // Next episode countdown
  useEffect(() => {
    if (nextCountdown === null) return;
    if (nextCountdown <= 0) {
      if (episodesData.nextEpisode) {
        navigate(`/watch/${episodesData.nextEpisode.id}`);
      }
      return;
    }
    const timer = window.setTimeout(() => setNextCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(timer);
  }, [nextCountdown, episodesData.nextEpisode, navigate]);

  // Request live frame decode on hidden preview video when hovering scrubber
  const seekPreviewFrame = useCallback((sec: number) => {
    const pv = previewVideoRef.current;
    if (!pv || !previewReadyRef.current) return;
    const quantized = Math.max(0, Math.round(sec * 2) / 2);
    if (previewSeeking.current) {
      previewPendingSec.current = quantized;
      return;
    }
    if (Math.abs(pv.currentTime - quantized) < 0.35) return;
    previewSeeking.current = true;
    try {
      pv.currentTime = quantized;
    } catch {
      previewSeeking.current = false;
    }
  }, []);

  const drawPreviewFrame = useCallback(() => {
    const pv = previewVideoRef.current;
    const canvas = previewCanvasRef.current;
    if (pv && canvas && pv.videoWidth > 0 && pv.videoHeight > 0) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(pv, 0, 0, canvas.width, canvas.height);
        setPreviewCanvasReady(true);
      }
    }
    previewSeeking.current = false;
    if (previewPendingSec.current !== null && pv) {
      const next = previewPendingSec.current;
      previewPendingSec.current = null;
      if (Math.abs(pv.currentTime - next) >= 0.35) {
        previewSeeking.current = true;
        try {
          pv.currentTime = next;
        } catch {
          previewSeeking.current = false;
        }
      }
    }
  }, []);

  const flash = (kind: "play" | "pause" | "back" | "fwd") => {
    setCenterFlash(kind);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setCenterFlash(null), 500);
  };

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    setEnded(false);
    setNextCountdown(null);
    setShowPauseCard(false);
    if (v.paused) {
      v.play().catch(() => {});
      flash("play");
    } else {
      v.pause();
      flash("pause");
    }
    pokeHud();
  }, [pokeHud]);

  const seekTo = useCallback(
    (targetSec: number) => {
      const total = duration || item?.durationSec || 0;
      const clamped = Math.max(0, total > 0 ? Math.min(total, targetSec) : targetSec);
      setEnded(false);
      setNextCountdown(null);
      currentSecRef.current = clamped;
      setCurrentTime(clamped);
      if (useTranscode) {
        setTranscodeOffset(clamped);
        setSeekPosterSec(Math.round(clamped));
        setBuffering(true);
      } else if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      persistProgress(clamped);
      pokeHud();
    },
    [duration, item?.durationSec, useTranscode, persistProgress, pokeHud],
  );

  const replayFromStart = useCallback(() => {
    setEnded(false);
    setNextCountdown(null);
    seekTo(0);
    videoRef.current?.play().catch(() => {});
  }, [seekTo]);

  const skipBy = useCallback(
    (delta: number) => {
      flash(delta < 0 ? "back" : "fwd");
      seekTo(currentSecRef.current + delta);
    },
    [seekTo],
  );

  const togglePiP = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      // ignore PiP errors
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      switch (e.key.toLowerCase()) {
        case " ":
        case "k":
          e.preventDefault();
          togglePlay();
          break;
        case "arrowleft":
        case "j":
          e.preventDefault();
          skipBy(-10);
          break;
        case "arrowright":
        case "l":
          e.preventDefault();
          skipBy(10);
          break;
        case "arrowup":
          e.preventDefault();
          setMuted(false);
          setVolume((v) => {
            const nv = Math.min(1, +(v + 0.1).toFixed(2));
            saveVolume(nv);
            return nv;
          });
          pokeHud();
          break;
        case "arrowdown":
          e.preventDefault();
          setVolume((v) => {
            const nv = Math.max(0, +(v - 0.1).toFixed(2));
            saveVolume(nv);
            return nv;
          });
          pokeHud();
          break;
        case "m":
          setMuted((m) => !m);
          pokeHud();
          break;
        case "f":
          toggleFullscreen();
          break;
        case "escape":
          if (openMenu !== "none") {
            setOpenMenu("none");
          } else if (videoError) {
            goBack();
          }
          break;
        case "c":
          if (tracks.subtitles.length > 0) {
            setSubtitleId((curr) => (curr === "off" ? tracks.subtitles[0].id : "off"));
          }
          break;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePlay, skipBy, toggleFullscreen, pokeHud, tracks.subtitles, openMenu]);

  function handleAudioChange(idx: number) {
    const pos = currentSecRef.current;
    setAudioIndex(idx);
    if (idx > 0 || adminQuality !== "original") {
      setTranscodeOffset(pos);
    }
  }

  function handleScrubPointer(e: React.PointerEvent<HTMLDivElement>) {
    const bar = scrubberRef.current;
    if (!bar) return;
    const total = duration || item?.durationSec || 0;
    if (total <= 0) return;

    const calc = (clientX: number) => {
      const rect = bar.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
      return { x, width: rect.width, sec: (x / rect.width) * total };
    };

    const start = calc(e.clientX);
    seekTo(start.sec);
    setHoverTime(start);
    seekPreviewFrame(start.sec);

    const onMove = (ev: PointerEvent) => {
      const next = calc(ev.clientX);
      setCurrentTime(next.sec);
      currentSecRef.current = next.sec;
      setHoverTime(next);
      seekPreviewFrame(next.sec);
      if (!useTranscode && videoRef.current) videoRef.current.currentTime = next.sec;
    };
    const onUp = (ev: PointerEvent) => {
      const end = calc(ev.clientX);
      seekTo(end.sec);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function goBack() {
    if (window.history.length > 1) navigate(-1);
    else navigate("/");
  }

  const token = getToken() ?? "";
  const effectiveDuration = duration || item?.durationSec || 0;
  const pct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;
  const bufPct = effectiveDuration > 0 ? Math.min(100, (bufferedEnd / effectiveDuration) * 100) : 0;

  const directSrc = id ? `/api/media/${id}/stream?token=${encodeURIComponent(token)}` : "";
  const src = id
    ? useTranscode
      ? `/api/media/${id}/transcode?token=${encodeURIComponent(token)}&q=${adminQuality}&audio=${audioIndex}${
          transcodeOffset > 0 ? `&t=${transcodeOffset.toFixed(1)}` : ""
        }`
      : directSrc
    : "";

  const epBadge = item ? episodeCode(item) : null;

  // Clamp frame preview horizontally so it never clips off the left or right viewport edges
  const previewLeftPx = hoverTime
    ? Math.max(98, Math.min(hoverTime.width - 98, hoverTime.x))
    : 0;
  const serverFrameSrc =
    id && hoverTime
      ? `/api/media/${id}/frame?t=${Math.round(hoverTime.sec)}&token=${encodeURIComponent(token)}`
      : "";

  return (
    <div className="player-page-root">
      <div className="cinema-outer">
        <div
          ref={stageRef}
          className={`cinema-player ${hudVisible || ended || videoError || openMenu !== "none" ? "hud-visible" : "hud-hidden"}`}
          onMouseMove={pokeHud}
          onClick={() => {
            if (openMenu !== "none") setOpenMenu("none");
          }}
        >
          {/* Hidden lightweight preview decoder for instant client-side timeline frame scrubbing */}
          {item && id && !forceTranscode && (
            <video
              ref={previewVideoRef}
              className="cinema-preview-decoder"
              src={directSrc}
              muted
              playsInline
              preload="metadata"
              crossOrigin="anonymous"
              onLoadedData={() => {
                previewReadyRef.current = true;
              }}
              onSeeked={drawPreviewFrame}
            />
          )}

          {item && id && (
            <video
              key={`${useTranscode ? `${id}-tc-${adminQuality}-${audioIndex}-${Math.floor(transcodeOffset)}` : `${id}-direct`}-${retryKey}`}
              ref={videoRef}
              className="cinema-video"
              src={src}
              autoPlay
              playsInline
              crossOrigin="anonymous"
              onClick={(e) => {
                e.stopPropagation();
                if (openMenu !== "none") {
                  setOpenMenu("none");
                  return;
                }
                togglePlay();
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                toggleFullscreen();
              }}
              onLoadedMetadata={() => {
                const v = videoRef.current;
                if (!v) return;
                // A transcoded fMP4 stream only reports the length buffered so far, so trust the library duration there.
                if (!useTranscode && Number.isFinite(v.duration) && v.duration > 0) {
                  setDuration(v.duration);
                } else if (useTranscode && item.durationSec) {
                  setDuration(item.durationSec);
                }
                if (!useTranscode && !initialSeekApplied.current) {
                  initialSeekApplied.current = true;
                  const resumeAt = startFromBeginning ? 0 : (item.progress?.[0]?.positionSec ?? 0);
                  if (resumeAt > 1 && (!v.duration || resumeAt < v.duration - 3)) {
                    v.currentTime = resumeAt;
                    setCurrentTime(resumeAt);
                    currentSecRef.current = resumeAt;
                  } else if (startFromBeginning) {
                    v.currentTime = 0;
                    setCurrentTime(0);
                    currentSecRef.current = 0;
                  }
                }
                v.volume = muted ? 0 : volume;
                v.playbackRate = speed;
                v.play().catch(() => {
                  v.muted = true;
                  setMuted(true);
                  v.play().catch(() => {});
                });
              }}
              onPlay={() => {
                setPlaying(true);
                setBuffering(false);
                setSeekPosterSec(null);
                setVideoError(false);
                setEnded(false);
                setShowPauseCard(false);
              }}
              onPause={() => {
                setPlaying(false);
                if (currentSecRef.current >= 1) persistProgress(currentSecRef.current);
              }}
              onWaiting={() => setBuffering(true)}
              onCanPlay={() => {
                setBuffering(false);
                setSeekPosterSec(null);
              }}
              onSeeking={() => setBuffering(true)}
              onSeeked={() => setBuffering(false)}
              onTimeUpdate={() => {
                const v = videoRef.current;
                if (!v) return;
                const pos = useTranscode ? transcodeOffset + v.currentTime : v.currentTime;
                currentSecRef.current = pos;
                setCurrentTime(pos);
                if (v.buffered.length > 0) {
                  const bEnd = v.buffered.end(v.buffered.length - 1);
                  setBufferedEnd(useTranscode ? transcodeOffset + bEnd : bEnd);
                }
              }}
              onEnded={() => {
                setPlaying(false);
                setEnded(true);
                setShowPauseCard(false);
                setOpenMenu("none");
                if (id) api.clearProgress(id).catch(() => {});
                if (episodesData.nextEpisode && prefs.autoNextEpisode) {
                  setNextCountdown(8);
                }
              }}
              onError={() => {
                if (!useTranscode) {
                  setForceTranscode(true);
                  setTranscodeOffset(currentSecRef.current);
                } else {
                  setVideoError(true);
                  setBuffering(false);
                }
              }}
            >
              {tracks.subtitles.map((sub) => (
                <track
                  key={sub.id}
                  id={sub.id}
                  kind="subtitles"
                  label={sub.label}
                  srcLang={sub.language}
                  src={`/api/media/${id}/subtitles/${encodeURIComponent(sub.id)}?token=${encodeURIComponent(token)}`}
                  default={subtitleId === sub.id}
                />
              ))}
            </video>
          )}

          {seekPosterSec !== null && id && (
            <img
              className="cinema-seek-poster"
              src={`/api/media/${id}/frame?t=${seekPosterSec}&token=${encodeURIComponent(token)}`}
              alt=""
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = "none";
              }}
            />
          )}

          {/* Top Bar: Pure single Back arrow button, zero clutter */}
          <div className="cinema-hud-top" onClick={(e) => e.stopPropagation()}>
            <div className="cinema-top-left">
              <button
                type="button"
                className="cinema-back-btn"
                title="Zurück"
                aria-label="Zurück"
                onClick={goBack}
              >
                <ArrowLeft size={22} strokeWidth={2.2} />
              </button>
              {item && (
                <div className="cinema-top-title">
                  <span className="cinema-top-name">{item.title}</span>
                  <span className="cinema-top-meta">
                    {[epBadge, item.year, effectiveDuration > 0 ? formatDuration(effectiveDuration) : null, item.height && item.height >= 1080 ? "HD" : null, adminQuality !== "original" ? `Qualität ${adminQuality}` : null]
                      .filter(Boolean)
                      .join("  ·  ")}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Idle Pause Overlay */}
          {showPauseCard && !playing && !ended && !buffering && item && (
            <div
              className="nf-pause-overlay"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
            >
              <div className="nf-pause-content">
                <div className="nf-pause-kicker">Du schaust</div>
                <h1 className="nf-pause-title">{item.title}</h1>
                <div className="nf-pause-meta">
                  {epBadge && <span>{epBadge}</span>}
                  {item.year && (
                    <>
                      {epBadge && <span aria-hidden="true">·</span>}
                      <span>{item.year}</span>
                    </>
                  )}
                  {effectiveDuration > 0 && (
                    <>
                      {(epBadge || item.year) && <span aria-hidden="true">·</span>}
                      <span>{formatDuration(effectiveDuration)}</span>
                    </>
                  )}
                </div>
                {item.overview && <p className="nf-pause-overview">{item.overview}</p>}
                {item.credits && <p className="nf-pause-credits">{item.credits}</p>}
              </div>
              <div className="nf-pause-tag">Pausiert</div>
            </div>
          )}

          {/* Center Feedback & Buffering */}
          {buffering && !ended && (
            <div className="cinema-center-indicator">
              <span className="cinema-loader" role="status" aria-label="Lädt" />
            </div>
          )}
          {videoError && (
            <div className="mediathek-player-error cinema-player-error" onClick={(e) => e.stopPropagation()}>
              <div className="cinema-error-card">
                <h3>Video konnte nicht geladen werden</h3>
                <p>Die Wiedergabe wurde unterbrochen oder das Format wird aktuell nicht unterstützt.</p>
                <div className="cinema-error-actions">
                  <button
                    type="button"
                    className="cinema-error-primary"
                    onClick={() => {
                      setVideoError(false);
                      setBuffering(true);
                      setRetryKey((k) => k + 1);
                    }}
                  >
                    <RefreshCw size={16} />
                    <span>Erneut versuchen</span>
                  </button>
                  <button type="button" className="cinema-error-secondary" onClick={goBack}>
                    <ArrowLeft size={16} />
                    <span>Zurück</span>
                  </button>
                </div>
              </div>
            </div>
          )}
          {!buffering && centerFlash && (
            <div className="cinema-center-indicator flash" key={centerFlash}>
              {centerFlash === "play" && <Play size={38} fill="currentColor" style={{ marginLeft: 4 }} />}
              {centerFlash === "pause" && <Pause size={38} fill="currentColor" />}
              {centerFlash === "back" && <RotateCcw size={34} />}
              {centerFlash === "fwd" && <RotateCw size={34} />}
            </div>
          )}

          {/* Post-Play / End Screen Overlay */}
          {ended && item && (
            <div className="nf-postplay" onClick={(e) => e.stopPropagation()}>
              <div className="nf-postplay-inner">
                {episodesData.nextEpisode ? (
                  <div className="nf-postplay-next">
                    <div className="nf-postplay-kicker">
                      {nextCountdown !== null
                        ? `${t("nextEpisodeStarting")} ${nextCountdown}s`
                        : t("nextEpisode")}
                    </div>
                    <h2 className="nf-postplay-title">{episodesData.nextEpisode.title}</h2>
                    {episodesData.nextEpisode.overview && (
                      <p className="nf-postplay-desc">{episodesData.nextEpisode.overview}</p>
                    )}
                    <div className="nf-postplay-actions">
                      <button
                        type="button"
                        className="primary nf-play-btn"
                        onClick={() => navigate(`/watch/${episodesData.nextEpisode!.id}`)}
                      >
                        <Play size={18} fill="currentColor" />
                        <span>{t("playNow")}</span>
                      </button>
                      <button type="button" className="ghost" onClick={replayFromStart}>
                        <RotateCcw size={16} />
                        <span>Erneut abspielen</span>
                      </button>
                      <button type="button" className="ghost" onClick={goBack}>
                        <ArrowLeft size={16} />
                        <span>Zurück</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="nf-postplay-done">
                    <div className="nf-postplay-kicker">Wiedergabe beendet</div>
                    <h2 className="nf-postplay-title">{item.title}</h2>
                    <div className="nf-postplay-actions">
                      <button type="button" className="primary nf-play-btn" onClick={replayFromStart}>
                        <RotateCcw size={17} />
                        <span>Erneut abspielen</span>
                      </button>
                      <button type="button" className="ghost" onClick={goBack}>
                        <ArrowLeft size={16} />
                        <span>Zurück</span>
                      </button>
                    </div>

                    {similar.length > 0 && (
                      <div className="nf-postplay-recs">
                        <div className="nf-postplay-recs-label">{t("moreLikeThis")}</div>
                        <div className="nf-postplay-grid">
                          {similar.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              className="nf-postplay-card"
                              onClick={() => navigate(`/watch/${s.id}`)}
                            >
                              <div className="nf-postplay-thumb" style={{ background: coverGradient(s.title) }}>
                                <img
                                  src={itemPosterSrc(s, true)}
                                  alt={s.title}
                                  referrerPolicy="no-referrer"
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = "none";
                                  }}
                                />
                                {s.logoUrl && (
                                  <img
                                    className="nf-more-thumb-logo"
                                    src={s.logoUrl}
                                    alt=""
                                    aria-hidden="true"
                                    referrerPolicy="no-referrer"
                                    onError={(e) => {
                                      (e.currentTarget as HTMLImageElement).style.display = "none";
                                    }}
                                  />
                                )}
                                <span className="nf-postplay-card-play">
                                  <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />
                                </span>
                              </div>
                              <div className="nf-postplay-card-title">{s.title}</div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Classic Floating "Intro überspringen" Button for Series Episodes */}
          {(() => {
            const isSeriesEp = Boolean(
              item?.showName || item?.seasonNumber != null || item?.episodeNumber != null || episodesData.episodes.length > 1,
            );
            const totalDur = duration || item?.durationSec || 0;
            const introEndSec =
              totalDur >= 180 ? Math.min(Math.max(60, Math.round(totalDur * 0.045)), 95) : Math.round(totalDur * 0.18);
            const showIntroBtn =
              isSeriesEp && !ended && !introSkipped && totalDur >= 45 && currentTime >= 5 && currentTime < introEndSec;
            if (!showIntroBtn) return null;
            return (
              <button
                type="button"
                className="cinema-skip-intro-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  setIntroSkipped(true);
                  seekTo(introEndSec);
                }}
              >
                <FastForward size={16} />
                <span>Intro überspringen</span>
              </button>
            );
          })()}

          {/* Signature movpot Floating Cinema Console HUD */}
          {!ended && (
            <div className="cinema-hud-bottom" onClick={(e) => e.stopPropagation()}>
              <div className="cinema-console">
                {/* Timeline Scrubber with Live Frame Thumbnail Preview */}
                <div className="cinema-scrub-row">
                  <span className="cinema-time-elapsed">{formatPlaybackTime(currentTime)}</span>
                  <div
                    ref={scrubberRef}
                    className="cinema-scrubber"
                  role="slider"
                  tabIndex={0}
                  aria-label="Seek"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(effectiveDuration || 0)}
                  aria-valuenow={Math.round(currentTime || 0)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    e.stopPropagation();
                    seekTo(Math.max(0, Math.min(effectiveDuration || Infinity, currentTime + (e.key === "ArrowRight" ? 5 : -5))));
                  }}
                    onPointerDown={handleScrubPointer}
                    onMouseMove={(e) => {
                      const bar = scrubberRef.current;
                      if (!bar || effectiveDuration <= 0) return;
                      const rect = bar.getBoundingClientRect();
                      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                      const sec = (x / rect.width) * effectiveDuration;
                      setHoverTime({ x, width: rect.width, sec });
                      seekPreviewFrame(sec);
                    }}
                    onMouseLeave={() => setHoverTime(null)}
                  >
                    {/* Live Frame Preview Card */}
                    <div
                      className={`cinema-frame-preview${hoverTime ? " visible" : ""}`}
                      style={{ left: previewLeftPx }}
                    >
                      <div className="cinema-frame-box">
                        {!previewCanvasReady && serverFrameSrc && (
                          <img
                            className="cinema-frame-img"
                            src={serverFrameSrc}
                            alt=""
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = "none";
                            }}
                          />
                        )}
                        <canvas
                          ref={previewCanvasRef}
                          width={192}
                          height={108}
                          className={`cinema-frame-canvas${previewCanvasReady ? " ready" : ""}`}
                        />
                        <span className="cinema-frame-time">{hoverTime ? formatPlaybackTime(hoverTime.sec) : "0:00"}</span>
                      </div>
                    </div>

                    <div className="cinema-scrub-track">
                      <div className="cinema-scrub-buf" style={{ width: `${bufPct}%` }} />
                      <div className="cinema-scrub-fill" style={{ width: `${pct}%` }} />
                      <div className="cinema-scrub-thumb" style={{ left: `${pct}%` }} />
                    </div>
                  </div>

                  <span className="cinema-time-total">{formatPlaybackTime(effectiveDuration)}</span>
                </div>

                {/* 3-Zone Console Controls Row */}
                <div className="cinema-controls-row">
                  {/* Left: Play, -10s, +10s, Hover-Expanding Volume */}
                  <div className="cinema-controls-left">
                    <div className="cinema-volume">
                      <button
                        type="button"
                        className="cinema-icon-btn"
                        onClick={() => setMuted((m) => !m)}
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
                          }}
                        />
                      </div>
                    </div>
                    {/* 2-Column Audio & Subtitles Picker */}
                    <div className="cinema-popover-wrap">
                      <button
                        type="button"
                        className={openMenu === "audioSub" || subtitleId !== "off" ? "cinema-icon-btn active" : "cinema-icon-btn"}
                        title="Audio & Untertitel"
                        onClick={() => setOpenMenu((m) => (m === "audioSub" ? "none" : "audioSub"))}
                      >
                        <Captions size={21} />
                      </button>
                      {openMenu === "audioSub" && (
                        <div className="cinema-popover cinema-audiosub-popover">
                          <div className="cinema-audiosub-col">
                            <div className="cinema-popover-title">{t("audioTrack")}</div>
                            {tracks.audio.length > 0 ? (
                              tracks.audio.map((a) => (
                                <button
                                  key={a.index}
                                  type="button"
                                  className={audioIndex === a.index ? "cinema-pop-opt active" : "cinema-pop-opt"}
                                  onClick={() => handleAudioChange(a.index)}
                                >
                                  <span className="cinema-pop-check">
                                    {audioIndex === a.index && <Check size={14} />}
                                  </span>
                                  <span>{a.title}</span>
                                </button>
                              ))
                            ) : (
                              <div className="cinema-pop-opt active">
                                <span className="cinema-pop-check">
                                  <Check size={14} />
                                </span>
                                <span>Original</span>
                              </div>
                            )}
                          </div>
                          <div className="cinema-audiosub-col">
                            <div className="cinema-popover-title">{t("subtitles")}</div>
                            <button
                              type="button"
                              className={subtitleId === "off" ? "cinema-pop-opt active" : "cinema-pop-opt"}
                              onClick={() => setSubtitleId("off")}
                            >
                              <span className="cinema-pop-check">
                                {subtitleId === "off" && <Check size={14} />}
                              </span>
                              <span>{t("subtitlesOff")}</span>
                            </button>
                            {tracks.subtitles.map((sub) => (
                              <button
                                key={sub.id}
                                type="button"
                                className={subtitleId === sub.id ? "cinema-pop-opt active" : "cinema-pop-opt"}
                                onClick={() => setSubtitleId(sub.id)}
                              >
                                <span className="cinema-pop-check">
                                  {subtitleId === sub.id && <Check size={14} />}
                                </span>
                                <span>{sub.label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Speed Popover — modern segmented glass selector */}
                    <div className="cinema-popover-wrap">
                      <button
                        type="button"
                        className={openMenu === "speed" || speed !== 1 ? "cinema-icon-btn cinema-speed-trigger active" : "cinema-icon-btn cinema-speed-trigger"}
                        title={t("speed")}
                        onClick={() => setOpenMenu((m) => (m === "speed" ? "none" : "speed"))}
                      >
                        {speed !== 1 ? <span className="cinema-speed-badge">{speed}×</span> : <Gauge size={20} />}
                      </button>
                      {openMenu === "speed" && (
                        <div className="cinema-popover cinema-speed-popover">
                          <div className="cinema-popover-title">{t("speed")}</div>
                          <div className="cinema-speed-grid">
                            {SPEEDS.map((sp) => (
                              <button
                                key={sp}
                                type="button"
                                className={speed === sp ? "cinema-speed-chip active" : "cinema-speed-chip"}
                                onClick={() => {
                                  setSpeed(sp);
                                  setOpenMenu("none");
                                }}
                              >
                                {`${sp}×`}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                  </div>

                  {/* Center: transport */}
                  <div className="cinema-controls-center">
                    <PlayerCenterControls playing={playing} onToggle={togglePlay} onSkip={skipBy} />
                  </div>

                  {/* Right: Next Episode, Episodes, Audio & Subtitles, Playback Speed ONLY, Watch Together, PiP, Fullscreen */}
                  <div className="cinema-controls-right">
                    {episodesData.nextEpisode && (
                      <button
                        type="button"
                        className="cinema-icon-btn"
                        title={`${t("nextEpisode")}: ${episodesData.nextEpisode.title}`}
                        onClick={() => navigate(`/watch/${episodesData.nextEpisode!.id}`)}
                      >
                        <SkipForward size={20} />
                      </button>
                    )}

                    {/* In-Player Episodes Selector (for Series) */}
                    {episodesData.episodes.length > 1 && (
                      <div className="cinema-popover-wrap">
                        <button
                          type="button"
                          className={openMenu === "episodes" ? "cinema-icon-btn active" : "cinema-icon-btn"}
                          title={t("episodes")}
                          onClick={() => setOpenMenu((m) => (m === "episodes" ? "none" : "episodes"))}
                        >
                          <ListVideo size={21} />
                        </button>
                        {openMenu === "episodes" && (
                          <div className="cinema-popover cinema-episodes-popover">
                            <div className="cinema-popover-title">
                              {episodesData.showName ? `${episodesData.showName} · ${t("episodes")}` : t("episodes")}
                            </div>
                            <div className="cinema-ep-scroll">
                              {episodesData.episodes.map((ep, idx) => {
                                const active = ep.id === item?.id;
                                return (
                                  <button
                                    key={ep.id}
                                    type="button"
                                    className={active ? "cinema-ep-item active" : "cinema-ep-item"}
                                    onClick={() => {
                                      setOpenMenu("none");
                                      if (!active) navigate(`/watch/${ep.id}`);
                                    }}
                                  >
                                    <span className="cinema-ep-index">{ep.episodeNumber ?? idx + 1}</span>
                                    <div className="cinema-ep-info">
                                      <span className="cinema-ep-name">{ep.title}</span>
                                      <span className="cinema-ep-dur">{formatDuration(ep.durationSec)}</span>
                                    </div>
                                    {active && <Play size={14} fill="currentColor" style={{ flexShrink: 0 }} />}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {typeof document !== "undefined" && document.pictureInPictureEnabled && (
                      <button type="button" className="cinema-icon-btn" onClick={togglePiP} title={t("pictureInPicture")}>
                        <PictureInPicture2 size={19} />
                      </button>
                    )}

                    <button type="button" className="cinema-icon-btn" onClick={toggleFullscreen} title={t("fullscreen")}>
                      {isFullscreen ? <Minimize size={20} /> : <Maximize size={20} />}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
