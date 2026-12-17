import { useCallback, useEffect, useState } from "react";

const TV_MODE_KEY = "movpot.tvMode";

export function useTvMode() {
  const [tvMode, setTvModeState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TV_MODE_KEY) === "1";
    } catch {
      return false;
    }
  });

  const setTvMode = useCallback((next: boolean) => {
    setTvModeState(next);
    try {
      localStorage.setItem(TV_MODE_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
    document.documentElement.dataset.tvMode = next ? "true" : "false";
    window.dispatchEvent(new CustomEvent("movpot:tv-mode", { detail: next }));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.tvMode = tvMode ? "true" : "false";
    const onExternal = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") setTvModeState(detail);
    };
    window.addEventListener("movpot:tv-mode", onExternal);
    return () => window.removeEventListener("movpot:tv-mode", onExternal);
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
