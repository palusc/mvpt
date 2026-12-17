import {
  ArrowLeft,
  Bell,
  BellRing,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info,
  Loader2,
  Play,
  Search,
  Tv2,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  getCached,
  getToken,
  MediathekCategory,
  MediathekResult,
  setCached,
  Settings as AppSettings,
} from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import { coverGradient, tintGradient } from "../components/MediaCard";
import RailRow from "../components/RailRow";
import StreamPlayer from "../components/StreamPlayer";
import TileCard from "../components/TileCard";
import TopNav from "../components/TopNav";
import { formatCompactDuration, formatDuration } from "../format";
import { useHeroSlider } from "../hooks/useHeroSlider";
import { useI18n } from "../i18n";
import { useWatchlist } from "../useWatchlist";

const HERO_INTERVAL_MS = 14000;
const SAVED_MEDIATHEK_KEY = "movpot_mediathek_saved";
const FOLLOW_KEY = "movpot_mediathek_follow";
const SAVED_CATEGORY = "__saved__";

const CHANNELS = [
  { label: "Alle Sender", value: "" },
  { label: "ARD", value: "ARD" },
  { label: "ZDF", value: "ZDF" },
  { label: "arte", value: "arte" },
  { label: "3sat", value: "3sat" },
  { label: "phoenix", value: "phoenix" },
  { label: "KiKA", value: "KiKA" },
];

function posterSrc(item: MediathekResult): string {
  const token = getToken();
  const params = new URLSearchParams({ u: item.videoUrl, t: "20" });
  if (item.websiteUrl) params.set("s", item.websiteUrl);
  if (token) params.set("token", token);
  return `/api/entertain/poster?${params.toString()}`;
}

function formatBroadcastDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return (Array.isArray(fallback) ? (Array.isArray(parsed) ? parsed : fallback) : parsed) as T;
  } catch {
    return fallback;
  }
}

function saveJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

/**
 * Mediathek, organised by KIND of programme (Krimi, Dokus, Kinder, …) – the broadcaster is only a
 * small side note on each tile. Programmes ("Sendungen") can be followed and appear as quick links.
 * Search on this page only searches the Mediathek.
 */
export default function MediathekPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const watchlist = useWatchlist();

  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string>("");
  const [searchChannel, setSearchChannel] = useState<string>("");
  const [results, setResults] = useState<MediathekResult[]>([]);
  const [total, setTotal] = useState(0);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<MediathekResult | null>(null);
  const [previewItem, setPreviewItem] = useState<MediathekResult | null>(null);
  const [previewHistory, setPreviewHistory] = useState<MediathekResult[]>([]);
  const [categories, setCategories] = useState<MediathekCategory[]>(() =>
    getCached<MediathekCategory[]>("mediathekCategories", []),
  );
  const [quicklinks, setQuicklinks] = useState<string[]>(() => getCached<string[]>("mediathekQuicklinks", []));
  const [browseBusy, setBrowseBusy] = useState(
    () => getCached<MediathekCategory[]>("mediathekCategories", []).length === 0,
  );
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [savedItems, setSavedItems] = useState<MediathekResult[]>(() => loadJson(SAVED_MEDIATHEK_KEY, []));
  const [follows, setFollows] = useState<string[]>(() => loadJson<string[]>(FOLLOW_KEY, []));
  const [show, setShow] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<"relevance" | "new" | "old" | "az">("relevance");
  const [listFilter, setListFilter] = useState("");
  useEffect(() => setListFilter(""), [query]);
  const [showItems, setShowItems] = useState<MediathekResult[]>([]);
  const [showBusy, setShowBusy] = useState(false);

  const savedIds = useMemo(() => new Set(savedItems.map((i) => i.id)), [savedItems]);
  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows]);

  const toggleSaved = useCallback((item: MediathekResult) => {
    setSavedItems((prev) => {
      const exists = prev.some((x) => x.id === item.id);
      const next = exists ? prev.filter((x) => x.id !== item.id) : [item, ...prev].slice(0, 60);
      saveJson(SAVED_MEDIATHEK_KEY, next);
      return next;
    });
  }, []);

  const toggleFollow = useCallback((topic: string) => {
    setFollows((prev) => {
      const exists = prev.some((x) => x.toLowerCase() === topic.toLowerCase());
      const next = exists ? prev.filter((x) => x.toLowerCase() !== topic.toLowerCase()) : [topic, ...prev];
      saveJson(FOLLOW_KEY, next);
      return next;
    });
  }, []);

  const openDetail = useCallback((item: MediathekResult) => {
    setPreviewHistory([]);
    setPreviewItem(item);
  }, []);

  const selectOtherDetail = useCallback((nextItem: MediathekResult) => {
    setPreviewItem((prev) => {
      if (prev && prev.id !== nextItem.id) setPreviewHistory((h) => [...h, prev]);
      return nextItem;
    });
  }, []);

  const goBackDetail = useCallback(() => {
    setPreviewHistory((h) => {
      if (h.length === 0) return h;
      setPreviewItem(h[h.length - 1]);
      return h.slice(0, -1);
    });
  }, []);

  const closeDetail = useCallback(() => {
    setPreviewHistory([]);
    setPreviewItem(null);
  }, []);

  const openShow = useCallback((topic: string) => {
    setSortMode("new");
    setListFilter("");
    setPreviewHistory([]);
    setPreviewItem(null);
    setQuery("");
    setActiveCategory("");
    setShow(topic);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    let alive = true;
    if (categories.length === 0) setBrowseBusy(true);
    api
      .mediathekBrowse()
      .then((res) => {
        if (!alive) return;
        setCached("mediathekCategories", res.categories);
        setCached("mediathekQuicklinks", res.quicklinks);
        setCategories(res.categories);
        setQuicklinks(res.quicklinks);
        setBrowseError(null);
      })
      .catch((err) => {
        if (alive) setBrowseError(err instanceof Error ? err.message : "Mediathek nicht erreichbar");
      })
      .finally(() => {
        if (alive) setBrowseBusy(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Episodes of the opened programme.
  useEffect(() => {
    if (!show) {
      setShowItems([]);
      return;
    }
    let alive = true;
    setShowBusy(true);
    api
      .mediathekSearch({ topic: show, q: "", limit: 48 })
      .then((res) => {
        if (alive) setShowItems(res.results);
      })
      .catch(() => {
        if (alive) setShowItems([]);
      })
      .finally(() => {
        if (alive) setShowBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [show]);

  // Live debounced search (Mediathek only).
  const trimmedQuery = query.trim();
  const searching = trimmedQuery.length > 0;

  useEffect(() => {
    if (trimmedQuery.length < 2) {
      setResults([]);
      setTotal(0);
      setSearchError(null);
      setSearchBusy(false);
      return;
    }
    let alive = true;
    setSearchBusy(true);
    setSearchError(null);
    const timer = window.setTimeout(() => {
      api
        .mediathekSearch({ q: trimmedQuery, channel: searchChannel || undefined, limit: 36 })
        .then((res) => {
          if (!alive) return;
          setResults(res.results);
          setTotal(res.total);
        })
        .catch((err) => {
          if (!alive) return;
          setSearchError(err instanceof Error ? err.message : "Suche fehlgeschlagen");
          setResults([]);
        })
        .finally(() => {
          if (alive) setSearchBusy(false);
        });
    }, 320);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery, searchChannel]);

  // Hero highlights: one standout long broadcast per kind of programme.
  const heroItems = useMemo<MediathekResult[]>(() => {
    const picks: MediathekResult[] = [];
    const used = new Set<string>();
    for (const cat of categories) {
      if (picks.length >= 5) break;
      const best =
        cat.items.find(
          (i) => (i.durationSec ?? 0) >= 1500 && Boolean(i.description) && !used.has((i.topic ?? i.id).toLowerCase()),
        ) ?? cat.items.find((i) => !used.has((i.topic ?? i.id).toLowerCase()));
      if (best) {
        used.add((best.topic ?? best.id).toLowerCase());
        picks.push(best);
      }
    }
    return picks;
  }, [categories]);

  const activeCategoryItems = useMemo(() => {
    if (!activeCategory) return [];
    if (activeCategory === SAVED_CATEGORY) return savedItems;
    return categories.find((c) => c.id === activeCategory)?.items ?? [];
  }, [activeCategory, savedItems, categories]);

  const activeCategoryLabel =
    activeCategory === SAVED_CATEGORY ? "Gemerkt" : categories.find((c) => c.id === activeCategory)?.label ?? "";

  // Quick links: followed programmes first, then the suggested ones.
  const chips = useMemo(() => {
    const out: { name: string; followed: boolean }[] = follows.map((name) => ({ name, followed: true }));
    for (const name of quicklinks) {
      if (!followSet.has(name.toLowerCase())) out.push({ name, followed: false });
    }
    return out;
  }, [follows, quicklinks, followSet]);

  const relatedForPreview = useMemo(() => {
    if (!previewItem) return [];
    const pool = [
      ...categories.flatMap((c) => c.items).filter((i) => i.topic && i.topic === previewItem.topic),
      ...categories.flatMap((c) => c.items),
      ...results,
    ];
    const seen = new Set<string>([previewItem.id]);
    const out: MediathekResult[] = [];
    for (const candidate of pool) {
      if (seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      out.push(candidate);
      if (out.length >= 6) break;
    }
    return out;
  }, [previewItem, categories, results]);

  const renderTile = (r: MediathekResult) => {
    const isSaved = savedIds.has(r.id);
    const durLabel = r.durationSec ? formatCompactDuration(r.durationSec) : null;
    return (
      <TileCard
        key={r.id}
        imageSrc={posterSrc(r)}
        seed={r.title}
        coverTitle={r.title}
        metaPrimary={r.title}
        metaSecondary={durLabel}
        kindLabel={r.topic ?? r.channel}
        genreLabel={r.topic ? r.channel : formatBroadcastDate(r.broadcastDate)}
        actionIcon="bookmark"
        actionActive={isSaved}
        actionLabel={isSaved ? t("onWatchlist") : t("addToWatchlist")}
        onAction={() => toggleSaved(r)}
        onFooterClick={() => openDetail(r)}
        onClick={() => openDetail(r)}
      />
    );
  };

  // Search hits grouped by programme: "MDR Garten" appears once as a show, not as 30 single episodes.
  const showGroups = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const map = new Map<string, MediathekResult[]>();
    for (const r of results) {
      if (!r.topic) continue;
      const key = r.topic.toLowerCase();
      const list = map.get(key);
      if (list) list.push(r);
      else map.set(key, [r]);
    }
    return [...map.values()]
      .filter((list) => list.length >= 2 || list[0].topic!.toLowerCase().includes(q))
      .sort((a, b) => b.length - a.length)
      .slice(0, 12);
  }, [results, trimmedQuery]);

  const applyView = (list: MediathekResult[]) => {
    const q = listFilter.trim().toLowerCase();
    let out = q ? list.filter((r) => `${r.title} ${r.topic ?? ""}`.toLowerCase().includes(q)) : list;
    if (sortMode !== "relevance") {
      const ts = (r: MediathekResult) => (r.broadcastDate ? Date.parse(r.broadcastDate) || 0 : 0);
      out = [...out].sort((a, b) =>
        sortMode === "new" ? ts(b) - ts(a) : sortMode === "old" ? ts(a) - ts(b) : a.title.localeCompare(b.title, "de"),
      );
    }
    return out;
  };

  const listToolbar = (
    <div className="mediathek-toolbar">
      <div className="mediathek-minisearch">
        <Search size={15} />
        <input
          type="search"
          placeholder="In der Liste filtern…"
          value={listFilter}
          onChange={(e) => setListFilter(e.target.value)}
          aria-label="In der Liste filtern"
        />
      </div>
      <div className="mediathek-sort" role="group" aria-label="Sortierung">
        {([["new", "Neueste"], ["old", "Älteste"], ["az", "A–Z"]] as const).map(([v, label]) => (
          <button key={v} type="button" className={sortMode === v ? "active" : ""} onClick={() => setSortMode(sortMode === v ? "relevance" : v)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  const renderShowTile = (list: MediathekResult[]) => {
    const topic = list[0].topic!;
    const isFollowed = followSet.has(topic.toLowerCase());
    return (
      <TileCard
        key={`show-${topic}`}
        imageSrc={posterSrc(list[0])}
        seed={topic}
        coverTitle={topic}
        metaPrimary={topic}
        metaSecondary={`${list.length}+ Folgen`}
        kindLabel="Sendung"
        genreLabel={list[0].channel}
        actionIcon="bookmark"
        actionActive={isFollowed}
        actionLabel={isFollowed ? "Ich folge dieser Sendung" : "Sendung folgen"}
        onAction={() => toggleFollow(topic)}
        onFooterClick={() => openShow(topic)}
        onClick={() => openShow(topic)}
      />
    );
  };

  const pillClass = (id: string) => `genre-pill${activeCategory === id ? " active" : ""}`;
  const followedRowItems = useMemo(() => {
    if (follows.length === 0) return [];
    const all = categories.flatMap((c) => c.items);
    return all.filter((i) => i.topic && followSet.has(i.topic.toLowerCase()));
  }, [follows, followSet, categories]);

  return (
    <div>
      <TopNav
        siteName={settings.siteName}
        active="mediathek"
        query={query}
        onQuery={setQuery}
        watchlistCount={watchlist.ids.size}
      />

      {searching ? (
        <div className="container search-results">
          <div className="section-title genre-filtered-head">
            <span>
              {t("searchResultsFor")} „{trimmedQuery}“
            </span>
            {!searchBusy && results.length > 0 && (
              <span className="genre-filtered-count">
                {results.length}
                {total > results.length ? ` / ${total.toLocaleString("de-DE")}` : ""}
              </span>
            )}
          </div>

          <div className="genre-switcher-bar" role="tablist" aria-label="Sender filtern" style={{ marginBottom: 18 }}>
            {CHANNELS.map((c) => (
              <button
                key={c.value || "all"}
                type="button"
                role="tab"
                aria-selected={searchChannel === c.value}
                className={`genre-pill${searchChannel === c.value ? " active" : ""}`}
                onClick={() => setSearchChannel(c.value)}
              >
                {c.label}
              </button>
            ))}
          </div>

          {trimmedQuery.length < 2 ? (
            <div className="empty-state">Bitte mindestens 2 Zeichen eingeben.</div>
          ) : searchBusy && results.length === 0 ? (
            <div className="mediathek-loading">
              <Loader2 size={22} className="spin" />
              <span>Suche in den Mediatheken…</span>
            </div>
          ) : searchError ? (
            <div className="empty-state">{searchError}</div>
          ) : results.length > 0 ? (
            <>
              {showGroups.length > 0 && (
                <RailRow title="Sendungen">{showGroups.map(renderShowTile)}</RailRow>
              )}
              {showGroups.length > 0 && <div className="section-title" style={{ marginTop: 26 }}>Einzelne Beiträge</div>}
              {listToolbar}
              <div className="grid genre-filtered-grid">{applyView(results).map(renderTile)}</div>
            </>
          ) : (
            <div className="empty-state">Keine Treffer — anderer Begriff oder Sender?</div>
          )}
        </div>
      ) : show ? (
        <div className="container mediathek-show">
          <div className="mediathek-show-head">
            <button type="button" className="ghost mediathek-show-back" onClick={() => setShow(null)}>
              <ArrowLeft size={16} />
              <span>Mediathek</span>
            </button>
            <h1 className="mediathek-show-title">{show}</h1>
            <button
              type="button"
              className={`mediathek-follow-btn${followSet.has(show.toLowerCase()) ? " is-on" : ""}`}
              onClick={() => toggleFollow(show)}
            >
              {followSet.has(show.toLowerCase()) ? <BellRing size={16} /> : <Bell size={16} />}
              <span>{followSet.has(show.toLowerCase()) ? "Ich folge" : "Folgen"}</span>
            </button>
          </div>
          {showBusy && showItems.length === 0 ? (
            <div className="mediathek-loading">
              <Loader2 size={22} className="spin" />
              <span>Folgen werden geladen…</span>
            </div>
          ) : showItems.length > 0 ? (
            <>
              {listToolbar}
              <div className="grid genre-filtered-grid">{applyView(showItems).map(renderTile)}</div>
            </>
          ) : (
            <div className="empty-state">Keine Folgen gefunden.</div>
          )}
        </div>
      ) : (
        <div>
          {heroItems.length > 0 ? (
            <MediathekHero
              items={heroItems}
              savedIds={savedIds}
              onToggleSave={toggleSaved}
              onPlay={(item) => setPlaying(item)}
              onOpenInfo={openDetail}
              pausedByModal={Boolean(playing || previewItem)}
            />
          ) : (
            <div className="banner stream-hero-banner" style={{ background: tintGradient("Mediathek") }}>
              <div className="hero-text is-in">
                <div className="hero-logo-wrap">
                  <h1>{t("mediathekTitle")}</h1>
                </div>
                <div className="meta-row nf-hero-meta">
                  <span>Krimi</span>
                  <span>Dokus</span>
                  <span>Kinder</span>
                  <span>Kultur</span>
                </div>
                {browseBusy && (
                  <div className="mediathek-hero-loading">
                    <Loader2 size={18} className="spin" />
                    <span>Sendungen werden geladen…</span>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="container rows">
            {chips.length > 0 && (
              <div className="mediathek-quicklinks" aria-label="Sendungen">
                <span className="mediathek-quicklinks-label">
                  <Tv2 size={15} />
                  Sendungen
                </span>
                <div className="mediathek-quicklinks-row">
                  {chips.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      className={`mediathek-chip${c.followed ? " is-followed" : ""}`}
                      onClick={() => openShow(c.name)}
                    >
                      {c.followed && <BellRing size={12} />}
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="genre-switcher-bar" role="tablist" aria-label="Art der Sendung">
              <button
                type="button"
                role="tab"
                aria-selected={activeCategory === ""}
                className={pillClass("")}
                onClick={() => setActiveCategory("")}
              >
                Alle
              </button>
              {savedItems.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === SAVED_CATEGORY}
                  className={pillClass(SAVED_CATEGORY)}
                  onClick={() => setActiveCategory((p) => (p === SAVED_CATEGORY ? "" : SAVED_CATEGORY))}
                >
                  Gemerkt
                </button>
              )}
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === c.id}
                  className={pillClass(c.id)}
                  onClick={() => setActiveCategory((p) => (p === c.id ? "" : c.id))}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {activeCategory && (
              <section className="genre-filtered-section">
                <div className="section-title genre-filtered-head">
                  <span>{activeCategoryLabel}</span>
                  <span className="genre-filtered-count">{activeCategoryItems.length}</span>
                </div>
                {activeCategoryItems.length > 0 ? (
                  <div className="grid genre-filtered-grid">{activeCategoryItems.map(renderTile)}</div>
                ) : (
                  <div className="empty-state">Noch nichts in dieser Rubrik.</div>
                )}
              </section>
            )}

            <div className={activeCategory ? "is-category-hidden" : undefined}>
              {followedRowItems.length > 0 && (
                <RailRow title="Neu von deinen Sendungen">{followedRowItems.slice(0, 18).map(renderTile)}</RailRow>
              )}
              {savedItems.length > 0 && <RailRow title="Gemerkt">{savedItems.map(renderTile)}</RailRow>}

              {categories.map((cat) => (
                <RailRow key={cat.id} title={cat.label}>
                  {cat.items.map(renderTile)}
                </RailRow>
              ))}

              {browseBusy && categories.length === 0 && (
                <div className="mediathek-loading">
                  <Loader2 size={22} className="spin" />
                  <span>Sendungen werden geladen…</span>
                </div>
              )}

              {!browseBusy && categories.length === 0 && (
                <EmptyBanner
                  icon={Search}
                  title={t("mediathekTitle")}
                  text={
                    browseError
                      ? `Die Mediathek ist gerade nicht erreichbar (${browseError}).`
                      : "Oben rechts nach Sendungen suchen — z. B. „Tatort“, „Maus“ oder „Kulturzeit“."
                  }
                  className="tv-empty"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {previewItem && (
        <MediathekDetailModal
          item={previewItem}
          previousItem={previewHistory.length > 0 ? previewHistory[previewHistory.length - 1] : null}
          related={relatedForPreview}
          isSaved={savedIds.has(previewItem.id)}
          isFollowing={Boolean(previewItem.topic && followSet.has(previewItem.topic.toLowerCase()))}
          onToggleSave={() => toggleSaved(previewItem)}
          onToggleFollow={() => previewItem.topic && toggleFollow(previewItem.topic)}
          onOpenShow={() => previewItem.topic && openShow(previewItem.topic)}
          onPlay={() => {
            const target = previewItem;
            closeDetail();
            setPlaying(target);
          }}
          onSelectOther={selectOtherDetail}
          onGoBack={goBackDetail}
          onClose={closeDetail}
        />
      )}

      {playing && (
        <StreamPlayer
          url={playing.videoUrl}
          title={playing.title}
          subtitle={[playing.topic, playing.channel].filter(Boolean).join(" · ")}
          fallbackUrl={playing.websiteUrl}
          onClose={() => setPlaying(null)}
        />
      )}
    </div>
  );
}

const MediathekHero = memo(function MediathekHero({
  items,
  savedIds,
  onToggleSave,
  onPlay,
  onOpenInfo,
  pausedByModal,
}: {
  items: MediathekResult[];
  savedIds: Set<string>;
  onToggleSave: (item: MediathekResult) => void;
  onPlay: (item: MediathekResult) => void;
  onOpenInfo: (item: MediathekResult) => void;
  pausedByModal: boolean;
}) {
  const { t } = useI18n();
  const [controlsHovered, setControlsHovered] = useState(false);
  const [bgFailed, setBgFailed] = useState<Record<string, boolean>>({});
  const touchStartX = useRef<number | null>(null);
  const slider = useHeroSlider(items);
  const n = items.length;
  const { current } = slider;
  const paused = pausedByModal || controlsHovered || n < 2 || slider.animating;

  if (!current) return null;

  const isSaved = savedIds.has(current.id);
  const dateLabel = formatBroadcastDate(current.broadcastDate);

  return (
    <div
      className="banner stream-hero-banner"
      style={{ background: tintGradient(current.title) }}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const start = touchStartX.current;
        touchStartX.current = null;
        if (start == null || n < 2) return;
        const dx = (e.changedTouches[0]?.clientX ?? start) - start;
        if (Math.abs(dx) > 48) slider.move(dx < 0 ? 1 : -1, true);
      }}
    >
      <div
        className={`hero-track${slider.instant ? " is-instant" : slider.fast ? " is-fast" : ""}`}
        style={{ transform: `translateX(${slider.shift}%)` }}
        aria-hidden="true"
      >
        {slider.panes.map((item) => (
          <div key={item.id} className="hero-pane" style={{ background: tintGradient(item.title) }}>
            {!bgFailed[item.id] && (
              <img
                className="hero-pane-img"
                src={posterSrc(item)}
                alt=""
                referrerPolicy="no-referrer"
                decoding="async"
                onError={() => setBgFailed((m) => ({ ...m, [item.id]: true }))}
              />
            )}
          </div>
        ))}
      </div>

      <div
        className={`hero-text is-${slider.textPhase}${slider.fast ? " is-fast" : ""}`}
        onMouseEnter={() => setControlsHovered(true)}
        onMouseLeave={() => setControlsHovered(false)}
      >
        <div className="hero-logo-wrap">
          <h1>{current.title}</h1>
        </div>
        <div className="meta-row nf-hero-meta">
          {current.topic && <span className="nf-hero-genre">{current.topic}</span>}
          {current.durationSec ? <span>{formatCompactDuration(current.durationSec)}</span> : null}
          {dateLabel && <span>{dateLabel}</span>}
          <span>{current.channel}</span>
        </div>
        <div className="banner-actions">
          <button type="button" className="primary nf-hero-play" onClick={() => onPlay(current)}>
            <Play size={18} fill="currentColor" />
            <span>{t("play")}</span>
          </button>
          <button type="button" className="nf-hero-info" onClick={() => onOpenInfo(current)}>
            <Info size={17} />
            <span>{t("moreInfo")}</span>
          </button>
          <button
            type="button"
            className={`ghost nf-icon-btn${isSaved ? " is-active" : ""}`}
            onClick={() => onToggleSave(current)}
            aria-label={isSaved ? t("onWatchlist") : t("addToWatchlist")}
            title={isSaved ? t("onWatchlist") : t("addToWatchlist")}
          >
            <Bookmark size={17} fill={isSaved ? "currentColor" : "none"} />
          </button>
        </div>
      </div>

      {n > 1 && (
        <>
          <button
            type="button"
            className="hero-nav-arrow hero-nav-prev"
            onClick={() => slider.move(-1, true)}
            onMouseEnter={() => setControlsHovered(true)}
            onMouseLeave={() => setControlsHovered(false)}
            aria-label="Vorherige Sendung"
          >
            <ChevronLeft size={22} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            className="hero-nav-arrow hero-nav-next"
            onClick={() => slider.move(1, true)}
            onMouseEnter={() => setControlsHovered(true)}
            onMouseLeave={() => setControlsHovered(false)}
            aria-label="Nächste Sendung"
          >
            <ChevronRight size={22} strokeWidth={2.1} />
          </button>
          <div
            className={paused ? "hero-dots is-paused" : "hero-dots"}
            onMouseEnter={() => setControlsHovered(true)}
            onMouseLeave={() => setControlsHovered(false)}
          >
            {items.map((item, i) => (
              <button
                key={item.id}
                type="button"
                className={i === slider.activeIndex ? "dot-btn active" : "dot-btn"}
                data-title={item.title}
                onClick={() => slider.goTo(i)}
                aria-label={item.title}
              >
                {i === slider.activeIndex && (
                  <span
                    key={`${item.id}-${slider.cycle}`}
                    className="dot-fill"
                    style={{
                      animationDuration: `${HERO_INTERVAL_MS}ms`,
                      animationPlayState: paused ? "paused" : "running",
                    }}
                    onAnimationEnd={() => {
                      if (!paused) slider.move(1, false);
                    }}
                  />
                )}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
});

function MediathekDetailModal({
  item,
  previousItem,
  related,
  isSaved,
  isFollowing,
  onToggleSave,
  onToggleFollow,
  onOpenShow,
  onPlay,
  onSelectOther,
  onGoBack,
  onClose,
}: {
  item: MediathekResult;
  previousItem: MediathekResult | null;
  related: MediathekResult[];
  isSaved: boolean;
  isFollowing: boolean;
  onToggleSave: () => void;
  onToggleFollow: () => void;
  onOpenShow: () => void;
  onPlay: () => void;
  onSelectOther: (item: MediathekResult) => void;
  onGoBack: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const backdropRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    setPosterFailed(false);
    if (backdropRef.current) backdropRef.current.scrollTop = 0;
    if (modalRef.current) modalRef.current.scrollTop = 0;
  }, [item.id]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const dateLabel = formatBroadcastDate(item.broadcastDate);

  return (
    <div
      ref={backdropRef}
      className="nf-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
    >
      <div ref={modalRef} className="nf-modal" onClick={(e) => e.stopPropagation()}>
        <div className="nf-hero" style={{ background: coverGradient(item.title) }}>
          {!posterFailed && (
            <img
              className="nf-hero-bg"
              src={posterSrc(item)}
              alt=""
              referrerPolicy="no-referrer"
              onError={() => setPosterFailed(true)}
            />
          )}
          <div className="nf-hero-scrim" />

          {previousItem && (
            <button
              type="button"
              className="nf-back-btn"
              onClick={onGoBack}
              aria-label="Zurück"
              title="Zurück"
            >
              <ArrowLeft size={16} />
              <span>Zurück</span>
            </button>
          )}

          <button type="button" className="nf-close-btn" onClick={onClose} aria-label={t("close")}>
            <X size={20} />
          </button>

          <div className="nf-hero-overlay">
            <h2 className="nf-hero-title">{item.title}</h2>
            <div className="nf-hero-actions">
              <button type="button" className="primary nf-play-btn" onClick={onPlay}>
                <Play size={18} fill="currentColor" />
                <span>{t("play")}</span>
              </button>
              <button
                type="button"
                className={`ghost nf-icon-btn${isSaved ? " is-active" : ""}`}
                onClick={onToggleSave}
                aria-label={isSaved ? t("onWatchlist") : t("addToWatchlist")}
                title={isSaved ? t("onWatchlist") : t("addToWatchlist")}
              >
                <Bookmark size={17} fill={isSaved ? "currentColor" : "none"} />
              </button>
              {item.topic && (
                <button
                  type="button"
                  className={`ghost nf-icon-btn${isFollowing ? " is-active" : ""}`}
                  onClick={onToggleFollow}
                  aria-label={isFollowing ? `„${item.topic}“ nicht mehr folgen` : `„${item.topic}“ folgen`}
                  title={isFollowing ? `„${item.topic}“ nicht mehr folgen` : `„${item.topic}“ folgen`}
                >
                  {isFollowing ? <BellRing size={17} /> : <Bell size={17} />}
                </button>
              )}
              {item.websiteUrl && (
                <a
                  href={item.websiteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="ghost nf-icon-btn"
                  aria-label="In der Mediathek öffnen"
                  title="In der Mediathek öffnen"
                  style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", textDecoration: "none" }}
                >
                  <ExternalLink size={16} />
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="nf-body">
          <div className={`nf-info-grid${item.topic || dateLabel ? "" : " single"}`}>
            <div className="nf-info-main">
              <div className="nf-meta-line">
                <span className="nf-badge">{item.channel}</span>
                {dateLabel && <span>{dateLabel}</span>}
                {item.durationSec ? <span>{formatDuration(item.durationSec)}</span> : null}
              </div>
              {item.description && <p className="nf-overview">{item.description}</p>}
              {item.topic && (
                <button type="button" className="mediathek-all-episodes" onClick={onOpenShow}>
                  Alle Folgen von „{item.topic}“
                  <ChevronRight size={15} />
                </button>
              )}
            </div>

            {(item.topic || dateLabel) && (
              <div className="nf-info-side">
                <div className="nf-side-row">
                  <span className="nf-side-label">Sender:</span>
                  <span className="nf-side-val">{item.channel}</span>
                </div>
                {item.topic && (
                  <div className="nf-side-row">
                    <span className="nf-side-label">Sendung:</span>
                    <span className="nf-side-val">{item.topic}</span>
                  </div>
                )}
                {dateLabel && (
                  <div className="nf-side-row">
                    <span className="nf-side-label">Ausstrahlung:</span>
                    <span className="nf-side-val">{dateLabel}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {related.length > 0 && (
            <div className="nf-section">
              <h3>Mehr aus der Mediathek</h3>
              <div className="nf-more-grid">
                {related.map((rel) => {
                  const relMeta = [
                    rel.durationSec ? formatCompactDuration(rel.durationSec) : null,
                    rel.topic,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <div key={rel.id} className="nf-more-card" role="button" tabIndex={0} onClick={() => onSelectOther(rel)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectOther(rel); } }}>
                      <div className="nf-more-thumb" style={{ background: coverGradient(rel.title) }}>
                        <img
                          className="nf-more-thumb-img"
                          src={posterSrc(rel)}
                          alt={rel.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = "none";
                          }}
                        />
                        <span className="nf-more-thumb-scrim" aria-hidden="true" />
                      </div>
                      <div className="nf-more-body">
                        <div className="nf-more-line">
                          <strong className="nf-more-title">{rel.title}</strong>
                          {relMeta && <span className="nf-more-meta">{relMeta}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
