import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { getToken } from "../api/client";

export function youtubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1) || null;
    if (u.hostname.includes("youtube.com")) {
      if (u.pathname.startsWith("/embed/")) return u.pathname.split("/")[2] || null;
      return u.searchParams.get("v");
    }
  } catch {
    /* not a valid URL */
  }
  return null;
}

export function canPreview(url: string | null | undefined): url is string {
  if (!url) return false;
  return youtubeId(url) !== null || /\.(mp4|webm|m4v)(\?|$)/i.test(url);
}

/**
 * Live preview layer:
 * 1) Direct-file trailers (.mp4/.webm) play here.
 * 2) YouTube trailers NEVER embed here (raw iframe shows YouTube's black
 *    buffering screen + center controls) — they play only in TrailerPlayer.
 * 3) Otherwise plays a live clip of the media file itself starting ~12% in.
 * Properly aborts and releases the <video> buffer on unmount to prevent network & GPU lag.
 */
export interface TrailerPreviewHandle {
  setMuted: (m: boolean) => void;
}

const TrailerPreview = forwardRef<TrailerPreviewHandle, {
  url?: string | null;
  mediaId?: string;
  durationSec?: number | null;
  muted?: boolean;
  volume?: number;
  className?: string;
  /** Fired once the preview is actually playing — gate backdrop hiding on this. */
  onReady?: () => void;
  onError?: () => void;
}>(function TrailerPreview({
  url,
  mediaId,
  durationSec,
  muted = false,
  volume = 0.22,
  className = "trailer-layer",
  onReady,
  onError,
}, ref) {
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useImperativeHandle(ref, () => ({
    setMuted: (m: boolean) => {
      const v = videoRef.current;
      if (!v) return;
      v.muted = m;
      if (!m) {
        v.volume = Math.max(0.1, Math.min(1, volume));
        void v.play().catch(() => {});
      }
    },
  }), [volume]);

  function markReady() {
    setReady(true);
    onReadyRef.current?.();
  }

  function markFailed() {
    setFailed(true);
    onErrorRef.current?.();
  }

  useEffect(() => {
    setFailed(false);
    setReady(false);
  }, [url, mediaId]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.volume = Math.max(0, Math.min(1, volume));
    v.muted = muted;
  }, [muted, volume]);

  // Abort ongoing HTTP range download & release decoder immediately on unmount
  useEffect(() => {
    const v = videoRef.current;
    return () => {
      if (!v) return;
      try {
        v.pause();
        v.removeAttribute("src");
        v.load();
      } catch {
        /* ignore cleanup errors */
      }
    };
  }, [url, mediaId]);

  function startSoftPlay(v: HTMLVideoElement) {
    v.volume = Math.max(0, Math.min(1, volume));
    v.muted = muted;
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => {});
    });
  }

  if (failed) return null;

  if (url) {
    // YouTube URLs intentionally fall through to the own-file clip below:
    // a raw embed shows YouTube's black buffering surface + center controls.
    // Real trailers only play in TrailerPlayer (explicit click, our HUD).
    if (/\.(mp4|webm|m4v)(\?|$)/i.test(url)) {
      return (
        <video
          ref={videoRef}
          className={`${className}${ready ? " ready" : ""}`}
          src={url}
          autoPlay
          muted={muted}
          loop
          playsInline
          preload="metadata"
          onLoadedMetadata={() => {
            if (videoRef.current) startSoftPlay(videoRef.current);
          }}
          onPlaying={markReady}
          onError={markFailed}
        />
      );
    }
  }

  if (!mediaId) return null;
  const token = getToken();
  const streamSrc = `/api/media/${mediaId}/stream${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  const previewStart = durationSec && durationSec >= 20 ? Math.min(180, Math.floor(durationSec * 0.12)) : 0;

  return (
    <video
      ref={videoRef}
      className={`${className}${ready ? " ready" : ""}`}
      src={streamSrc}
      autoPlay
      muted={muted}
      loop
      playsInline
      preload="metadata"
      onLoadedMetadata={() => { const v = videoRef.current; if (!v) return; startSoftPlay(v); if (previewStart > 0 && Number.isFinite(v.duration) && previewStart < v.duration - 5) { const seek = () => { try { v.currentTime = previewStart; } catch { /* noop */ } }; v.addEventListener("playing", seek, { once: true }); } }}
      onPlaying={markReady}
      onError={markFailed}
    />
  );
});

export default TrailerPreview;
