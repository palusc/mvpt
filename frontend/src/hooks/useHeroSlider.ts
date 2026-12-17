import { useCallback, useEffect, useRef, useState } from "react";

const PRE_SWIPE_MS = 420;
const MOVE_MS = 780;
const FAST_MOVE_MS = 440;
const POST_BEAT_MS = 140;

type TextPhase = "in" | "out" | "hidden";

/**
 * Animated hero carousel state shared by all hero banners (same motion as Start/Filme/Serien):
 * text glides out, the artwork strip slides sideways (one track, no cross-fade), text glides back in.
 * Render `track` panes inside `.hero-track` with `style={{ transform: translateX(shift%) }}`.
 */
export function useHeroSlider<T extends { id: string }>(items: T[]) {
  const [activeId, setActiveId] = useState<string | null>(items[0]?.id ?? null);
  const [shownId, setShownId] = useState<string | null>(items[0]?.id ?? null);
  const [track, setTrack] = useState<T[]>([]);
  const [shift, setShift] = useState(0);
  const [instant, setInstant] = useState(true);
  const [fast, setFast] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [textPhase, setTextPhase] = useState<TextPhase>("in");
  const [cycle, setCycle] = useState(0);

  const itemsRef = useRef(items);
  const activeRef = useRef<string | null>(activeId);
  const busy = useRef(false);
  const timers = useRef<number[]>([]);
  const rafs = useRef<number[]>([]);
  itemsRef.current = items;
  activeRef.current = activeId;

  const clearAll = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    rafs.current.forEach((r) => cancelAnimationFrame(r));
    rafs.current = [];
  };

  useEffect(() => clearAll, []);

  // Keep ids valid when the item list changes.
  useEffect(() => {
    if (items.length === 0) return;
    if (!activeId || !items.some((i) => i.id === activeId)) {
      setActiveId(items[0].id);
      setShownId(items[0].id);
    } else if (!shownId || !items.some((i) => i.id === shownId)) {
      setShownId(activeId);
    }
  }, [items, activeId, shownId]);

  const slideTo = useCallback((to: T, dir: 1 | -1, manual: boolean) => {
    const list = itemsRef.current;
    if (list.length < 2) return;
    if (busy.current) {
      if (!manual) return;
      clearAll();
      busy.current = false;
    }
    const from = list.find((i) => i.id === activeRef.current) ?? list[0];
    if (!from || from.id === to.id) return;
    busy.current = true;
    setAnimating(true);
    setFast(manual);
    setActiveId(to.id);

    const run = () => {
      setTextPhase("hidden");
      setInstant(true);
      setTrack(dir === 1 ? [from, to] : [to, from]);
      setShift(dir === 1 ? 0 : -100);
      const r1 = requestAnimationFrame(() => {
        const r2 = requestAnimationFrame(() => {
          setInstant(false);
          setShift(dir === 1 ? -100 : 0);
          timers.current.push(
            window.setTimeout(() => {
              setTrack([]);
              setShift(0);
              setInstant(true);
              setShownId(to.id);
              const done = () => {
                setCycle((c) => c + 1);
                setTextPhase("in");
                setAnimating(false);
                busy.current = false;
              };
              if (manual) done();
              else timers.current.push(window.setTimeout(done, POST_BEAT_MS));
            }, (manual ? FAST_MOVE_MS : MOVE_MS) + 20),
          );
        });
        rafs.current.push(r2);
      });
      rafs.current.push(r1);
    };

    if (manual) run();
    else {
      setTextPhase("out");
      timers.current.push(window.setTimeout(run, PRE_SWIPE_MS));
    }
  }, []);

  const move = useCallback(
    (dir: 1 | -1, manual = false) => {
      const list = itemsRef.current;
      if (list.length < 2) return;
      const from = Math.max(0, list.findIndex((i) => i.id === activeRef.current));
      const next = list[(from + dir + list.length) % list.length];
      slideTo(next, dir, manual);
    },
    [slideTo],
  );

  const goTo = useCallback(
    (index: number) => {
      const list = itemsRef.current;
      const n = list.length;
      if (n < 2) return;
      const from = Math.max(0, list.findIndex((i) => i.id === activeRef.current));
      const target = ((index % n) + n) % n;
      if (target === from) return;
      const fwd = (target - from + n) % n;
      slideTo(list[target], fwd <= n - fwd ? 1 : -1, true);
    },
    [slideTo],
  );

  const current = items.find((i) => i.id === shownId) ?? items[0];
  const activeIndex = Math.max(0, items.findIndex((i) => i.id === activeId));
  const panes: T[] = track.length ? track : current ? [current] : [];

  return { current, activeIndex, panes, shift, instant, fast, animating, textPhase, cycle, move, goTo };
}
