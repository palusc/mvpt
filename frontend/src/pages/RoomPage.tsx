import {
  ArrowLeft,
  Check,
  Copy,
  Film,
  Flame,
  Gauge,
  Heart,
  Link2,
  Loader2,
  Maximize,
  MessageSquare,
  Minimize,
  PartyPopper,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  ThumbsUp,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  api,
  getSavedVolume,
  getSession,
  getToken,
  saveVolume,
  MediaItem,
  RoomMessage,
  RoomParticipant,
  RoomReactionKind,
  Settings as AppSettings,
} from "../api/client";
import { getProfileAvatarStyle, ProfileAvatarContent } from "../components/ProfileAvatar";
import Skip10Icon from "../components/Skip10Icon";
import TopNav from "../components/TopNav";
import { formatPlaybackTime } from "../format";
import { useFullscreen } from "../hooks/useFullscreen";
import { useI18n } from "../i18n";

const SYNC_THRESHOLD_SEC = 1.8;
const POLL_MS = 1400;
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

const REACTIONS: { kind: RoomReactionKind; label: string; color: string }[] = [
  { kind: "heart", label: "Gefällt mir", color: "#fb7185" },
  { kind: "flame", label: "Stark", color: "#fb923c" },
  { kind: "thumbsUp", label: "Top", color: "#60a5fa" },
  { kind: "sparkles", label: "Magisch", color: "#facc15" },
  { kind: "party", label: "Feiern", color: "#c084fc" },
];

interface FloatingReaction {
  id: string;
  kind: RoomReactionKind;
  author: string;
  leftPct: number;
}

function ReactionIcon({ kind, size = 16 }: { kind: RoomReactionKind; size?: number }) {
  switch (kind) {
    case "heart":
      return <Heart size={size} fill="currentColor" />;
    case "flame":
      return <Flame size={size} fill="currentColor" />;
    case "thumbsUp":
      return <ThumbsUp size={size} />;
    case "sparkles":
      return <Sparkles size={size} />;
    case "party":
      return <PartyPopper size={size} />;
  }
}

function getReactionColor(kind: RoomReactionKind): string {
  return REACTIONS.find((r) => r.kind === kind)?.color ?? "#fff";
}

function formatClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export default function RoomPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { code } = useParams<{ code: string }>();
  const session = getSession();

  const [item, setItem] = useState<MediaItem | null>(null);
  const [hostName, setHostName] = useState<string>("");
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [error, setError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggle: toggleFullscreen } = useFullscreen(stageRef);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const applyingRemote = useRef(false);
  const hideTimer = useRef<number | undefined>(undefined);
  const itemIdRef = useRef<string | null>(null);
  const seenReactionsRef = useRef<Set<string>>(new Set());
  const seenMsgCountRef = useRef<number>(0);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [bufferedSec, setBufferedSec] = useState(0);
  const [volume, setVolume] = useState(getSavedVolume);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [hudVisible, setHudVisible] = useState(true);
  const [copiedMode, setCopiedMode] = useState<"code" | "link" | null>(null);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState(0);
  const [canvasPreviewReady, setCanvasPreviewReady] = useState(false);

  // Watch Party interactive features
  const [chatOpen, setChatOpen] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [chatInput, setChatInput] = useState("");
  const [sendingMsg, setSendingMsg] = useState(false);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);

  // Switch title modal inside room
  const [pickerOpen, setPickerOpen] = useState(false);
  const [catalog, setCatalog] = useState<MediaItem[]>([]);
  const [pickerQuery, setPickerQuery] = useState("");
  const [switchingMedia, setSwitchingMedia] = useState(false);

  const spawnFloatingReaction = useCallback((id: string, kind: RoomReactionKind, author: string) => {
    if (seenReactionsRef.current.has(id)) return;
    seenReactionsRef.current.add(id);
    const leftPct = 14 + Math.random() * 72;
    setFloatingReactions((prev) => [...prev.slice(-18), { id, kind, author, leftPct }]);
    window.setTimeout(() => {
      setFloatingReactions((prev) => prev.filter((r) => r.id !== id));
    }, 3200);
  }, []);

  const applyRoomPayload = useCallback(
    (room: Awaited<ReturnType<typeof api.getRoom>>, isInitial = false) => {
      setHostName(room.hostName);
      setParticipants(room.participants ?? []);
      setMessages(room.messages ?? []);

      if (isInitial) {
        seenMsgCountRef.current = room.messages?.length ?? 0;
        for (const r of room.reactions ?? []) {
          seenReactionsRef.current.add(r.id);
        }
      } else {
        for (const r of room.reactions ?? []) {
          spawnFloatingReaction(r.id, r.kind, r.author);
        }
      }

      if (itemIdRef.current !== room.mediaItem.id) {
        itemIdRef.current = room.mediaItem.id;
        setItem(room.mediaItem);
        setCanvasPreviewReady(false);
        setDurationSec(room.mediaItem.durationSec ?? 0);
        setCurrentSec(room.positionSec ?? 0);
      }
    },
    [spawnFloatingReaction],
  );

  // Track unread chat messages when drawer is collapsed
  useEffect(() => {
    if (chatOpen) {
      seenMsgCountRef.current = messages.length;
      setUnreadCount(0);
    } else if (messages.length > seenMsgCountRef.current) {
      setUnreadCount((c) => c + (messages.length - seenMsgCountRef.current));
      seenMsgCountRef.current = messages.length;
    }
  }, [messages.length, chatOpen]);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, chatOpen]);

  // Initial room fetch
  useEffect(() => {
    if (!code) return;
    api
      .getRoom(code)
      .then((room) => applyRoomPayload(room, true))
      .catch(() => setError(t("roomNotFound")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // Live room sync + chat + participants + reactions poll
  useEffect(() => {
    if (!code) return;
    const interval = window.setInterval(async () => {
      try {
        const room = await api.getRoom(code);
        applyRoomPayload(room, false);
        const video = videoRef.current;
        if (!video) return;
        applyingRemote.current = true;
        if (Math.abs(video.currentTime - room.positionSec) > SYNC_THRESHOLD_SEC) {
          video.currentTime = room.positionSec;
        }
        if (room.isPlaying && video.paused) await video.play().catch(() => {});
        if (!room.isPlaying && !video.paused) video.pause();
      } catch {
        // ignore transient poll errors
      } finally {
        window.setTimeout(() => {
          applyingRemote.current = false;
        }, 250);
      }
    }, POLL_MS);
    return () => window.clearInterval(interval);
  }, [code, applyRoomPayload]);

  // Load library catalog when switching title modal is opened
  useEffect(() => {
    if (!pickerOpen || catalog.length > 0) return;
    api
      .mediaItems({ sort: "addedAt", order: "desc" })
      .then(setCatalog)
      .catch(() => {});
  }, [pickerOpen, catalog.length]);

  const pushState = useCallback(() => {
    const video = videoRef.current;
    if (!video || !code || applyingRemote.current) return;
    api.updateRoom(code, video.currentTime, !video.paused).catch(() => {});
  }, [code]);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused && !speedOpen) setHudVisible(false);
    }, 3200);
  }, [speedOpen]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    revealHud();
  }, [revealHud]);

  const seekTo = useCallback(
    (sec: number) => {
      const v = videoRef.current;
      if (!v) return;
      const total = durationSec || v.duration || 0;
      const clamped = Math.max(0, total > 0 ? Math.min(total, sec) : sec);
      v.currentTime = clamped;
      setCurrentSec(clamped);
      pushState();
      revealHud();
    },
    [durationSec, pushState, revealHud],
  );

  const togglePip = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else if (document.pictureInPictureEnabled) {
      v.requestPictureInPicture().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape" && pickerOpen) {
        setPickerOpen(false);
        return;
      }
      if (e.code === "Space" || e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime ?? 0) - 10);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekTo((videoRef.current?.currentTime ?? 0) + 10);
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
  }, [togglePlay, seekTo, toggleFullscreen, pickerOpen]);

  // Live instant canvas frame preview on scrubber hover
  useEffect(() => {
    const pv = previewVideoRef.current;
    if (!pv || hoverSec === null) return;
    if (pv.readyState >= 1 && Math.abs(pv.currentTime - hoverSec) > 0.35) {
      try {
        pv.currentTime = hoverSec;
      } catch {
        // ignore seek race
      }
    }
  }, [hoverSec]);

  function handlePreviewSeeked() {
    const pv = previewVideoRef.current;
    const canvas = previewCanvasRef.current;
    if (!pv || !canvas || pv.videoWidth === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(pv, 0, 0, canvas.width, canvas.height);
    setCanvasPreviewReady(true);
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    const text = chatInput.trim();
    if (!code || !text || sendingMsg) return;
    setSendingMsg(true);
    setChatInput("");
    try {
      const msg = await api.sendRoomMessage(code, text);
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    } catch {
      setChatInput(text);
    } finally {
      setSendingMsg(false);
    }
  }

  async function handleSendReaction(kind: RoomReactionKind) {
    if (!code) return;
    try {
      const reaction = await api.sendRoomReaction(code, kind);
      spawnFloatingReaction(reaction.id, reaction.kind, reaction.author);
    } catch {
      // ignore
    }
  }

  async function handleSwitchMedia(nextItem: MediaItem) {
    if (!code || switchingMedia) return;
    setSwitchingMedia(true);
    try {
      const updated = await api.changeRoomMedia(code, nextItem.id);
      itemIdRef.current = updated.mediaItem.id;
      setItem(updated.mediaItem);
      setCanvasPreviewReady(false);
      setDurationSec(updated.mediaItem.durationSec ?? 0);
      setCurrentSec(0);
      setPickerOpen(false);
      setPickerQuery("");
    } catch {
      // ignore
    } finally {
      setSwitchingMedia(false);
    }
  }

  function copyCode() {
    if (!code) return;
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedMode("code");
    window.setTimeout(() => setCopiedMode(null), 2000);
  }

  function copyInviteLink() {
    if (!code) return;
    const url = `${window.location.origin}/room/${code}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedMode("link");
    window.setTimeout(() => setCopiedMode(null), 2000);
  }

  const filteredCatalog = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return catalog.slice(0, 32);
    return catalog
      .filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          (m.showName?.toLowerCase().includes(q) ?? false) ||
          (m.genre?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 32);
  }, [catalog, pickerQuery]);

  const token = getToken();
  const src = item ? `/api/media/${item.id}/stream?token=${encodeURIComponent(token ?? "")}` : "";
  const pct = durationSec > 0 ? Math.min(100, (currentSec / durationSec) * 100) : 0;
  const bufPct = durationSec > 0 ? Math.min(100, (bufferedSec / durationSec) * 100) : 0;

  if (error) {
    return (
      <div>
        <TopNav siteName={settings.siteName} />
        <div className="container" style={{ paddingTop: 24 }}>
          <div className="error">{error}</div>
          <p style={{ marginTop: 14 }}>
            <Link to="/party" style={{ color: "var(--text-dim)", textDecoration: "none" }}>
              Zur Watch Party Lobby
            </Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="player-page-root">
      <div className={`room-stage-layout${chatOpen ? " chat-open" : ""}`} ref={stageRef}>
        {/* Main Cinema Stage */}
        <div
          className={`cinema-player room-cinema-stage ${hudVisible || !playing ? "hud-visible" : "hud-hidden"}`}
          onMouseMove={revealHud}
          onMouseLeave={() => playing && !speedOpen && setHudVisible(false)}
          onClick={() => {
            if (speedOpen) {
              setSpeedOpen(false);
              return;
            }
            togglePlay();
          }}
          onDoubleClick={toggleFullscreen}
        >
          {item ? (
            <>
              <video
                key={`${item.id}-${retryKey}`}
                ref={videoRef}
                className="cinema-video"
                src={src}
                autoPlay
                playsInline
                onLoadedMetadata={() => {
                  const v = videoRef.current;
                  if (v) {
                    v.volume = volume;
                    v.playbackRate = playbackRate;
                    if (Number.isFinite(v.duration) && v.duration > 0) setDurationSec(v.duration);
                  }
                }}
                onPlay={() => {
                  setPlaying(true);
                  setBuffering(false);
                  setVideoError(false);
                  pushState();
                }}
                onPause={() => {
                  setPlaying(false);
                  setHudVisible(true);
                  pushState();
                }}
                onSeeked={pushState}
                onWaiting={() => setBuffering(true)}
                onCanPlay={() => setBuffering(false)}
                onError={() => {
                  setVideoError(true);
                  setBuffering(false);
                }}
                onTimeUpdate={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  setCurrentSec(v.currentTime);
                  if (v.buffered.length > 0) setBufferedSec(v.buffered.end(v.buffered.length - 1));
                }}
              />
              {/* Hidden decoder video for instant timeline frame previews */}
              <video
                key={`pv-${item.id}`}
                ref={previewVideoRef}
                src={src}
                muted
                playsInline
                preload="metadata"
                onSeeked={handlePreviewSeeked}
                style={{ display: "none" }}
              />
            </>
          ) : (
            <div className="cinema-center-indicator">
              <Loader2 size={42} className="spin" />
            </div>
          )}

          {/* Floating Live Reactions Overlay */}
          <div className="room-floating-reactions" aria-hidden="true">
            {floatingReactions.map((r) => (
              <div
                key={r.id}
                className="room-float-chip"
                style={{ left: `${r.leftPct}%`, color: getReactionColor(r.kind) }}
              >
                <ReactionIcon kind={r.kind} size={18} />
                <span>{r.author}</span>
              </div>
            ))}
          </div>

          {/* Top Watch Party HUD */}
          <div className="cinema-hud-top" onClick={(e) => e.stopPropagation()}>
            <div className="cinema-top-left">
              <button
                type="button"
                className="cinema-back-btn"
                title="Zur Watch Party Lobby"
                aria-label="Zur Watch Party Lobby"
                onClick={() => navigate("/party")}
              >
                <ArrowLeft size={22} strokeWidth={2.2} />
              </button>
            </div>

            <h1 className="sr-only">{item?.title ?? "Watch Party"}</h1>

            {code && (
              <div className="cinema-top-right">
                <button
                  type="button"
                  className="cinema-icon-btn"
                  onClick={() => setPickerOpen(true)}
                  title="Film oder Folge wechseln"
                  aria-label="Film oder Folge wechseln"
                >
                  <Film size={21} />
                </button>
                <button
                  type="button"
                  className={`cinema-icon-btn${copiedMode === "link" ? " active" : ""}`}
                  onClick={copyInviteLink}
                  title={copiedMode === "link" ? "Einladungslink kopiert" : "Einladungslink kopieren"}
                  aria-label="Einladungslink kopieren"
                >
                  {copiedMode === "link" ? <Check size={21} /> : <Link2 size={21} />}
                </button>
                <button
                  type="button"
                  className={`cinema-icon-btn${chatOpen ? " active" : ""}`}
                  onClick={() => setChatOpen((o) => !o)}
                  title={chatOpen ? "Chat ausblenden" : "Chat & Zuschauer anzeigen"}
                  aria-label="Chat & Zuschauer"
                >
                  <MessageSquare size={21} />
                  {!chatOpen && unreadCount > 0 && <span className="cinema-icon-dot">{unreadCount}</span>}
                </button>
              </div>
            )}
          </div>

          {/* Center Buffering */}
          {buffering && (
            <div className="cinema-center-indicator">
              <Loader2 size={42} className="spin" />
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

          {/* Bottom Cinema Controls HUD */}
          <div className="cinema-hud-bottom" onClick={(e) => e.stopPropagation()}>
            <div className="cinema-console">
              <div className="cinema-scrub-row">
                <div
                  ref={scrubberRef}
                  className="cinema-scrubber"
                  role="slider"
                  tabIndex={0}
                  aria-label="Seek"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(durationSec || 0)}
                  aria-valuenow={Math.round(currentSec || 0)}
                  onKeyDown={(e) => {
                    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                    e.preventDefault();
                    e.stopPropagation();
                    seekTo(Math.max(0, Math.min(durationSec || Infinity, currentSec + (e.key === "ArrowRight" ? 5 : -5))));
                  }}
                  onMouseMove={(e) => {
                    if (!scrubberRef.current || !durationSec) return;
                    const rect = scrubberRef.current.getBoundingClientRect();
                    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
                    const ratio = x / rect.width;
                    setHoverSec(ratio * durationSec);
                    setHoverX(Math.max(98, Math.min(rect.width - 98, x)));
                  }}
                  onMouseLeave={() => setHoverSec(null)}
                  onClick={(e) => {
                    if (!scrubberRef.current || !durationSec) return;
                    const rect = scrubberRef.current.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    seekTo(ratio * durationSec);
                  }}
                >
                  {item && (
                    <div
                      className={`cinema-frame-preview${hoverSec !== null ? " visible" : ""}`}
                      style={{ left: hoverX }}
                    >
                      <div className="cinema-frame-box">
                        {hoverSec !== null && (
                          <img
                            className="cinema-frame-img"
                            src={`/api/media/${item.id}/frame?t=${Math.round(hoverSec)}&token=${encodeURIComponent(token ?? "")}`}
                            alt=""
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = "none";
                            }}
                          />
                        )}
                        <canvas
                          ref={previewCanvasRef}
                          width={320}
                          height={180}
                          className={`cinema-frame-canvas${canvasPreviewReady ? " ready" : ""}`}
                        />
                        <span className="cinema-frame-time">
                          {hoverSec !== null ? formatPlaybackTime(hoverSec) : "0:00"}
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="cinema-scrub-track">
                    <div className="cinema-scrub-buf" style={{ width: `${bufPct}%` }} />
                    <div className="cinema-scrub-fill" style={{ width: `${pct}%` }} />
                    <div className="cinema-scrub-thumb" style={{ left: `${pct}%` }} />
                  </div>
                </div>
                <span className="cinema-time-toggle">-{formatPlaybackTime(Math.max(0, durationSec - currentSec))}</span>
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
                  <button
                    type="button"
                    className="cinema-icon-btn"
                    onClick={() => seekTo(currentSec - 10)}
                    title="-10s"
                  >
                    <Skip10Icon dir="back" size={24} />
                  </button>
                  <button
                    type="button"
                    className="cinema-icon-btn"
                    onClick={() => seekTo(currentSec + 10)}
                    title="+10s"
                  >
                    <Skip10Icon dir="forward" size={24} />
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
                      {muted || volume === 0 ? <VolumeX size={22} /> : <Volume2 size={22} />}
                    </button>
                    <div className="cinema-vol-reveal">
                      <input
                        type="range"
                        className="cinema-vol-slider"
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

                <div className="cinema-controls-center">
                  {item && (
                    <div className="cinema-center-title">
                      <span className="cinema-center-name">{item.title}</span>
                    </div>
                  )}
                </div>

                <div className="cinema-controls-right">
                  {/* Speed Popover */}
                  <div className="cinema-popover-wrap">
                    <button
                      type="button"
                      className={`cinema-icon-btn${speedOpen ? " active" : ""}`}
                      onClick={() => setSpeedOpen((o) => !o)}
                      title="Wiedergabegeschwindigkeit"
                    >
                      <Gauge size={20} />
                    </button>
                    {speedOpen && (
                      <div className="cinema-popover cinema-speed-popover">
                        <div className="cinema-popover-title">Geschwindigkeit</div>
                        <div className="cinema-speed-track">
                          {PLAYBACK_RATES.map((rate) => (
                            <button
                              key={rate}
                              type="button"
                              className={`cinema-speed-step${playbackRate === rate ? " active" : ""}`}
                              onClick={() => {
                                setPlaybackRate(rate);
                                if (videoRef.current) videoRef.current.playbackRate = rate;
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

                  <button type="button" className="cinema-icon-btn" onClick={togglePip} title="Bild-in-Bild">
                    <PictureInPicture2 size={20} />
                  </button>

                  <button type="button" className="cinema-icon-btn" onClick={toggleFullscreen} title={t("fullscreen")}>
                    {isFullscreen ? <Minimize size={21} /> : <Maximize size={21} />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Collapsible Watch Party Live Chat & Participants Drawer */}
        {chatOpen && (
          <aside className="room-chat-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="room-chat-head">
              <div>
                <div className="room-chat-title">Watch Party</div>
                <div className="room-chat-sub">
                  <button
                    type="button"
                    className="room-inline-copy"
                    onClick={copyCode}
                    title="Raumcode kopieren"
                  >
                    <span>Raum {code}</span>
                    {copiedMode === "code" ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                  <span>· {hostName || "Host"}</span>
                </div>
              </div>
              <div className="room-chat-head-actions">
                <button
                  type="button"
                  className="room-chat-close"
                  onClick={copyInviteLink}
                  title={copiedMode === "link" ? "Link kopiert" : "Einladungslink kopieren"}
                  aria-label="Einladungslink kopieren"
                >
                  {copiedMode === "link" ? <Check size={16} /> : <Link2 size={16} />}
                </button>
                <button
                  type="button"
                  className="room-chat-close"
                  onClick={() => setChatOpen(false)}
                  aria-label="Chat schließen"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Live Participants Strip */}
            <div className="room-participants-bar">
              <div className="room-participants-label">
                <Users size={13} />
                <span>
                  {participants.length === 1 ? "1 Zuschauer" : `${participants.length} Zuschauer`}
                </span>
              </div>
              <div className="room-participants-list">
                {participants.map((p) => {
                  const { bg } = getProfileAvatarStyle(p.name, p.avatar);
                  return (
                    <div key={p.userId} className="room-participant-item" title={p.name}>
                      <span className="room-mini-avatar" style={{ background: bg }}>
                        <ProfileAvatarContent name={p.name} avatar={p.avatar} iconSize={12} />
                      </span>
                      <span>{p.name}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Chat Messages Stream */}
            <div className="room-chat-messages">
              {messages.length === 0 ? (
                <div className="room-chat-empty">
                  Sag Hallo oder sende eine Live-Reaktion während des Films.
                </div>
              ) : (
                messages.map((m) => {
                  if (m.system) {
                    return (
                      <div key={m.id} className="room-chat-system">
                        {m.text}
                      </div>
                    );
                  }
                  const isMine = session?.name === m.author;
                  const { bg } = getProfileAvatarStyle(m.author, m.avatar);
                  return (
                    <div key={m.id} className={`room-chat-msg${isMine ? " mine" : ""}`}>
                      <span className="room-mini-avatar" style={{ background: bg }}>
                        <ProfileAvatarContent name={m.author} avatar={m.avatar} iconSize={12} />
                      </span>
                      <div className="room-chat-msg-body">
                        <div className="room-chat-msg-meta">
                          <strong>{m.author}</strong>
                          <span>{formatClock(m.createdAt)}</span>
                        </div>
                        <p>{m.text}</p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Quick Live Reactions Bar */}
            <div className="room-reaction-bar" aria-label="Live-Reaktionen">
              {REACTIONS.map((r) => (
                <button
                  key={r.kind}
                  type="button"
                  className="room-reaction-btn"
                  style={{ color: r.color }}
                  title={r.label}
                  aria-label={r.label}
                  onClick={() => handleSendReaction(r.kind)}
                >
                  <ReactionIcon kind={r.kind} size={17} />
                </button>
              ))}
            </div>

            {/* Chat Composer */}
            <form className="room-chat-form" onSubmit={handleSendChat}>
              <input
                type="text"
                placeholder="Nachricht schreiben…"
                value={chatInput}
                maxLength={400}
                onChange={(e) => setChatInput(e.target.value)}
                aria-label="Nachricht schreiben"
              />
              <button type="submit" className="room-chat-send" disabled={!chatInput.trim() || sendingMsg} title="Senden">
                <Send size={16} />
              </button>
            </form>
          </aside>
        )}

        {/* In-Room Switch Title Modal */}
        {pickerOpen && (
          <div className="room-picker-backdrop" role="dialog" aria-modal="true" onClick={() => setPickerOpen(false)}>
            <div className="room-picker-modal" onClick={(e) => e.stopPropagation()}>
              <div className="room-picker-head">
                <div>
                  <h3>Titel für die Party wechseln</h3>
                  <p>Alle Zuschauer im Raum wechseln automatisch mit.</p>
                </div>
                <button
                  type="button"
                  className="room-chat-close"
                  onClick={() => setPickerOpen(false)}
                  aria-label="Schließen"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="room-picker-search">
                <Search size={15} />
                <input
                  autoFocus
                  type="search"
                  placeholder="Film oder Serie suchen…"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                />
              </div>
              <div className="room-picker-list">
                {filteredCatalog.map((m) => {
                  const isCurrent = m.id === item?.id;
                  const thumb =
                    m.backdropUrl ||
                    m.posterUrl ||
                    `/api/media/${m.id}/thumbnail?token=${encodeURIComponent(token ?? "")}`;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`room-picker-row${isCurrent ? " active" : ""}`}
                      disabled={switchingMedia || isCurrent}
                      onClick={() => handleSwitchMedia(m)}
                    >
                      <img
                        src={thumb}
                        alt={m.title}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.opacity = "0";
                        }}
                      />
                      <div className="room-picker-info">
                        <strong>{m.title}</strong>
                        <span>
                          {[m.year, m.genre].filter(Boolean).join(" · ") || "Bereit"}
                        </span>
                      </div>
                      <span className="room-picker-action">
                        {isCurrent ? "Läuft" : switchingMedia ? "…" : "Wählen"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
