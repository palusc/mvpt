import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * One horizontal rail everywhere (Filme/Serien/TV/Mediathek):
 * - Section title + silky swipe arrows that hide cleanly when at the start/end of the row.
 * - Custom eased horizontal scroll animation for smooth swipe feel on arrow clicks.
 */
export default function RailRow({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const animRafRef = useRef<number | null>(null);
  const animTargetRef = useRef<number | null>(null);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);
  const [pointerInRow, setPointerInRow] = useState(false);

  const checkPointerInBand = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".rail-arrow")) {
      setPointerInRow(true);
      return;
    }
    const scroller = scrollerRef.current;
    if (!scroller) {
      setPointerInRow(true);
      return;
    }
    const rect = scroller.getBoundingClientRect();
    const inTile = Boolean(target?.closest(".nf-tile, .card"));
    const inBand = inTile || (e.clientY >= rect.top + 8 && e.clientY <= rect.bottom - 64);
    setPointerInRow(inBand);
  }, []);

  useEffect(() => {
    if (!pointerInRow) return;
    const clear = () => setPointerInRow(false);
    window.addEventListener("blur", clear);
    return () => window.removeEventListener("blur", clear);
  }, [pointerInRow]);

  const cancelAnim = useCallback(() => {
    if (animRafRef.current != null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    animTargetRef.current = null;
  }, []);

  const update = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanPrev(el.scrollLeft > 6);
    setCanNext(maxScroll > 6 && el.scrollLeft < maxScroll - 6);
  }, []);

  useEffect(() => {
    update();
    const el = scrollerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    el.addEventListener("scroll", update, { passive: true });
    el.addEventListener("wheel", cancelAnim, { passive: true });
    el.addEventListener("touchstart", cancelAnim, { passive: true });
    return () => {
      cancelAnim();
      ro.disconnect();
      el.removeEventListener("scroll", update);
      el.removeEventListener("wheel", cancelAnim);
      el.removeEventListener("touchstart", cancelAnim);
    };
  }, [children, update, cancelAnim]);

  const nudge = (dir: 1 | -1) => {
    const el = scrollerRef.current;
    if (!el) return;

    const baseScroll = animTargetRef.current ?? el.scrollLeft;
    cancelAnim();

    const start = el.scrollLeft;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll < 2) return;

    // Measure exact live tile pitch & padding so arrow paging ALWAYS lands
    // on an exact whole-tile boundary flush with the left gutter (parallel across all rows).
    const tiles = Array.from(el.children).filter(
      (node): node is HTMLElement => node instanceof HTMLElement,
    );
    let target: number;
    if (tiles.length >= 2) {
      const style = window.getComputedStyle(el);
      const padLeft = parseFloat(style.paddingLeft) || 0;
      const padRight = parseFloat(style.paddingRight) || 0;
      const originLeft = tiles[0].offsetLeft;
      const tilePitch = tiles[1].offsetLeft - originLeft;
      const gap = Math.max(0, tilePitch - tiles[0].offsetWidth);
      const innerWidth = Math.max(1, el.clientWidth - padLeft - padRight);
      const visibleCols = Math.max(1, Math.round((innerWidth + gap) / Math.max(1, tilePitch)));

      // Build exact gutter-aligned scroll stop for every tile index 0..maxIdx
      const stops: number[] = [];
      for (let i = 0; i < tiles.length; i++) {
        const stop = Math.max(0, tiles[i].offsetLeft - originLeft);
        if (stop <= maxScroll + 4) {
          stops.push(Math.min(maxScroll, stop));
        }
      }
      if (stops.length === 0) stops.push(0);

      // Find nearest current tile index
      let curIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < stops.length; i++) {
        const d = Math.abs(stops[i] - baseScroll);
        if (d < bestDist) {
          bestDist = d;
          curIdx = i;
        }
      }

      const nextIdx =
        dir === 1
          ? Math.min(stops.length - 1, curIdx + visibleCols)
          : Math.max(0, curIdx - visibleCols);
      target = stops[nextIdx];
    } else {
      const step = Math.round(el.clientWidth * 0.85);
      target = Math.max(0, Math.min(maxScroll, baseScroll + dir * step));
    }

    const delta = target - start;
    if (Math.abs(delta) < 2) return;

    animTargetRef.current = target;
    const prevSnap = el.style.scrollSnapType;
    const prevBehavior = el.style.scrollBehavior;
    el.style.scrollSnapType = "none";
    el.style.scrollBehavior = "auto";

    const duration = 520;
    const t0 = performance.now();

    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      // Silky quartic ease-out swipe curve
      const eased = 1 - Math.pow(1 - p, 4);
      el.scrollLeft = start + delta * eased;
      if (p < 1) {
        animRafRef.current = requestAnimationFrame(tick);
      } else {
        el.scrollLeft = target;
        animRafRef.current = null;
        animTargetRef.current = null;
        el.style.scrollSnapType = prevSnap;
        el.style.scrollBehavior = prevBehavior;
        update();
      }
    };

    animRafRef.current = requestAnimationFrame(tick);
  };

  return (
    <div className={`rail${className ? ` ${className}` : ""}`}>
      <div className="section-title rail-title">
        <span>{title}</span>
      </div>
      <div
        className={`rail-body${pointerInRow ? " is-pointer-in-row" : ""}`}
        onPointerEnter={checkPointerInBand}
        onPointerMove={checkPointerInBand}
        onPointerLeave={() => setPointerInRow(false)}
      >
        <div className="grid row rail-scroller rail-fixed" ref={scrollerRef}>
          {children}
        </div>
        <span
          className={`rail-edge-fade rail-edge-prev${canPrev ? " is-visible" : ""}`}
          aria-hidden="true"
        />
        <span
          className={`rail-edge-fade rail-edge-next${canNext ? " is-visible" : ""}`}
          aria-hidden="true"
        />
        <button
          type="button"
          className={`rail-arrow rail-arrow-prev${canPrev ? "" : " is-hidden"}`}
          onClick={(e) => {
            nudge(-1);
            if (e.detail > 0) e.currentTarget.blur();
          }}
          aria-label="Zurück"
          aria-hidden={!canPrev}
          tabIndex={canPrev ? 0 : -1}
        >
          <ChevronLeft size={22} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className={`rail-arrow rail-arrow-next${canNext ? "" : " is-hidden"}`}
          onClick={(e) => {
            nudge(1);
            if (e.detail > 0) e.currentTarget.blur();
          }}
          aria-label="Weiter"
          aria-hidden={!canNext}
          tabIndex={canNext ? 0 : -1}
        >
          <ChevronRight size={22} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}
