import { useCallback, useEffect, useState } from "react";

const TV_MODE_KEY = "movpot.tvMode";
const VIEW_MODE_KEY = "movpot.viewMode";

export type ViewMode = "auto" | "desktop" | "mobile" | "tv";

function readViewMode(): ViewMode {
  try {
    const v = localStorage.getItem(VIEW_MODE_KEY);
    if (v === "auto" || v === "desktop" || v === "mobile" || v === "tv") return v;
    if (localStorage.getItem(TV_MODE_KEY) === "1") return "tv";
  } catch {
    // ignore
  }
  return "auto";
}

/** Applies the per-device view mode: viewport width + data attribute for CSS. */
export function applyViewMode(mode: ViewMode) {
  const root = document.documentElement;
  root.dataset.view = mode;
  root.dataset.tvMode = mode === "tv" ? "true" : "false";
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (meta) {
    const touch = window.matchMedia("(pointer: coarse)").matches;
    meta.content =
      mode === "desktop" && touch
        ? "width=1280, initial-scale=1"
        : "width=device-width, initial-scale=1, viewport-fit=cover";
  }
}

export function useViewMode() {
  const [mode, setModeState] = useState<ViewMode>(readViewMode);
  const setMode = useCallback((next: ViewMode) => {
    setModeState(next);
    try {
      localStorage.setItem(VIEW_MODE_KEY, next);
      localStorage.setItem(TV_MODE_KEY, next === "tv" ? "1" : "0");
    } catch {
      // ignore
    }
    applyViewMode(next);
    window.dispatchEvent(new CustomEvent("movpot:view-mode", { detail: next }));
  }, []);
  useEffect(() => {
    applyViewMode(mode);
    const on = (e: Event) => setModeState((e as CustomEvent<ViewMode>).detail);
    window.addEventListener("movpot:view-mode", on);
    return () => window.removeEventListener("movpot:view-mode", on);
  }, [mode]);
  return { mode, setMode };
}

export function useTvMode() {
  const { mode, setMode } = useViewMode();
  const tvMode = mode === "tv";
  const setTvMode = useCallback((next: boolean) => setMode(next ? "tv" : "auto"), [setMode]);

  // Remote control: Back / media keys of Android TV, Tizen and webOS
  useEffect(() => {
    if (!tvMode) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      const back = e.key === "GoBack" || e.key === "BrowserBack" || e.keyCode === 10009 || e.keyCode === 461;
      if (back) {
        e.preventDefault();
        window.history.back();
        return;
      }
      const video = document.querySelector<HTMLVideoElement>("video");
      if (!video) return;
      if (e.key === "MediaPlayPause" || e.keyCode === 415 || e.keyCode === 19 || e.keyCode === 179) {
        e.preventDefault();
        void (video.paused ? video.play() : video.pause());
      } else if (e.key === "MediaTrackNext" || e.keyCode === 417 || e.key === "MediaFastForward") {
        video.currentTime += 30;
      } else if (e.key === "MediaTrackPrevious" || e.keyCode === 412 || e.key === "MediaRewind") {
        video.currentTime -= 30;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tvMode]);

  // Spatial D-Pad navigation for Smart TV remotes / arrow keys when TV mode is active
  useEffect(() => {
    if (!tvMode) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
      // Don't hijack arrow keys inside the video player
      if (target?.closest(".cinema-player")) return;

      const focusables = Array.from(
        document.querySelectorAll<HTMLElement>(
          'a[href]:not([tabindex="-1"]), button:not(:disabled):not([tabindex="-1"]), [tabindex="0"]',
        ),
      ).filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 4 && r.height > 4 && r.bottom >= 0 && r.top <= window.innerHeight * 2;
      });
      if (focusables.length === 0) return;

      const active = document.activeElement as HTMLElement | null;
      if (!active || !focusables.includes(active)) {
        e.preventDefault();
        focusables[0].focus();
        return;
      }

      const ar = active.getBoundingClientRect();
      const acx = ar.left + ar.width / 2;
      const acy = ar.top + ar.height / 2;

      let best: HTMLElement | null = null;
      let bestScore = Infinity;

      for (const el of focusables) {
        if (el === active) continue;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = cx - acx;
        const dy = cy - acy;

        if (e.key === "ArrowRight" && dx <= 8) continue;
        if (e.key === "ArrowLeft" && dx >= -8) continue;
        if (e.key === "ArrowDown" && dy <= 8) continue;
        if (e.key === "ArrowUp" && dy >= -8) continue;

        const primary = e.key === "ArrowLeft" || e.key === "ArrowRight" ? Math.abs(dx) : Math.abs(dy);
        const cross = e.key === "ArrowLeft" || e.key === "ArrowRight" ? Math.abs(dy) : Math.abs(dx);
        const score = primary + cross * 2.4;
        if (score < bestScore) {
          bestScore = score;
          best = el;
        }
      }

      if (best) {
        e.preventDefault();
        best.focus();
        best.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tvMode]);

  return { tvMode, setTvMode, toggleTvMode: () => setTvMode(!tvMode) };
}
