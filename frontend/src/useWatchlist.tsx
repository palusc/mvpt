import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, getCached, getSession, getToken, MediaItem, setCached } from "./api/client";

export interface WatchlistContextValue {
  items: MediaItem[];
  ids: Set<string>;
  toggle: (item: MediaItem) => Promise<void>;
  refresh: () => Promise<void>;
  /** Thumbs per item: 1 like, -1 dislike (learning signal for recommendations). */
  ratings: Map<string, number>;
  rate: (item: MediaItem, value: 1 | -1) => Promise<void>;
}

const WatchlistContext = createContext<WatchlistContextValue>({
  items: [],
  ids: new Set(),
  toggle: async () => {},
  refresh: async () => {},
  ratings: new Map(),
  rate: async () => {},
});

export function WatchlistProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<MediaItem[]>(() => getCached("watchlist", []));
  const [ratings, setRatings] = useState<Map<string, number>>(() => new Map());

  const ids = useMemo(() => new Set(items.map((i) => i.id)), [items]);

  const refresh = useCallback(async () => {
    const token = getToken();
    if (!token) return;
    const [list, myRatings] = await Promise.all([api.watchlist(), api.myRatings().catch(() => [] as { mediaItemId: string; value: number }[])]);
    setItems(list);
    setRatings(new Map(myRatings.map((r) => [r.mediaItemId, r.value])));
  }, []);

  const rate = useCallback(async (item: MediaItem, value: 1 | -1) => {
    const prev = ratings.get(item.id) ?? 0;
    const nextValue = prev === value ? 0 : value;
    setRatings((m) => {
      const next = new Map(m);
      if (nextValue === 0) next.delete(item.id);
      else next.set(item.id, nextValue);
      return next;
    });
    try {
      await api.rateItem(item.id, value);
    } catch {
      setRatings((m) => {
        const next = new Map(m);
        if (prev === 0) next.delete(item.id);
        else next.set(item.id, prev);
        return next;
      });
    }
  }, [ratings]);

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  const toggle = useCallback(
    async (item: MediaItem) => {
      if (ids.has(item.id)) {
        setItems((prev) => {
          const next = prev.filter((i) => i.id !== item.id);
          setCached("watchlist", next);
          return next;
        });
        await api.removeFromWatchlist(item.id);
      } else {
        setItems((prev) => {
          const next = [item, ...prev.filter((i) => i.id !== item.id)];
          setCached("watchlist", next);
          return next;
        });
        await api.addToWatchlist(item.id);
      }
    },
    [ids],
  );

  const value = useMemo(() => ({ items, ids, toggle, refresh, ratings, rate }), [items, ids, toggle, refresh, ratings, rate]);

  return <WatchlistContext.Provider value={value}>{children}</WatchlistContext.Provider>;
}

export function useWatchlist(): WatchlistContextValue {
  return useContext(WatchlistContext);
}
