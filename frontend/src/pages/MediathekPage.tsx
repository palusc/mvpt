import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Info,
  Loader2,
  Play,
  Search,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  getCached,
  getToken,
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
import { useI18n } from "../i18n";
import { useWatchlist } from "../useWatchlist";

const HERO_INTERVAL_MS = 14000;
const SAVED_MEDIATHEK_KEY = "movpot_mediathek_saved";
const SAVED_CATEGORY = "__saved__";

const CHANNELS = [
  { label: "Alle", value: "" },
  { label: "ARD", value: "ARD" },
  { label: "ZDF", value: "ZDF" },
  { label: "arte", value: "arte" },
  { label: "3sat", value: "3sat" },
  { label: "phoenix", value: "phoenix" },
  { label: "KiKA", value: "KiKA" },
];

/** Browse-on-load suggestions: curated real queries per public broadcaster. */
const SUGGESTIONS: { channel: string; label: string; q: string }[] = [
  { channel: "ARD", label: "ARD", q: "Tatort" },
  { channel: "ZDF", label: "ZDF", q: "Kommissar" },
  { channel: "arte", label: "arte", q: "Dokumentation" },
  { channel: "3sat", label: "3sat", q: "Kulturzeit" },
  { channel: "phoenix", label: "phoenix", q: "Geschichte" },
  { channel: "KiKA", label: "KiKA", q: "Sendung mit der Maus" },
];

interface BrowseRow {
  label: string;
  items: MediathekResult[];
}

function posterSrc(item: MediathekResult): string {
  const token = getToken();
  const params = new URLSearchParams({ u: item.videoUrl, t: "20" });
  if (token) params.set("token", token);
  return `/api/entertain/poster?${params.toString()}`;
}

function formatBroadcastDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function loadSavedItems(): MediathekResult[] {
  try {
    const raw = localStorage.getItem(SAVED_MEDIATHEK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSavedItems(items: MediathekResult[]) {
  try {
    localStorage.setItem(SAVED_MEDIATHEK_KEY, JSON.stringify(items.slice(0, 60)));
  } catch {
    // ignore storage errors
  }
}

/**
 * Mediathek unified 1:1 with Start/Filme/Serien:
 * - TopNav integrated live search (debounced, with sender filter pills)
 * - Full-bleed dark-glass Hero Carousel featuring top highlights across broadcasters
 * - Zero-reload sender category pills (Alle, Gemerkt, ARD, ZDF, arte, 3sat, phoenix, KiKA)
 * - Clicking a tile opens the matching dark-glass Detail Modal (with related broadcasts & Play)
 * - Instant revisit caching via memCache + cinema StreamPlayer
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
  const [browse, setBrowse] = useState<BrowseRow[]>(() => getCached<BrowseRow[]>("mediathekBrowse", []));
  const [browseBusy, setBrowseBusy] = useState(
    () => getCached<BrowseRow[]>("mediathekBrowse", []).length === 0,
  );
  const [savedItems, setSavedItems] = useState<MediathekResult[]>(loadSavedItems);

  const savedIds = useMemo(() => new Set(savedItems.map((i) => i.id)), [savedItems]);

  const toggleSaved = useCallback((item: MediathekResult) => {
    setSavedItems((prev) => {
      const exists = prev.some((x) => x.id === item.id);
      const next = exists ? prev.filter((x) => x.id !== item.id) : [item, ...prev];
      saveSavedItems(next);
      return next;
    });
  }, []);

  const openDetail = useCallback((item: MediathekResult) => {
    setPreviewHistory([]);
    setPreviewItem(item);
  }, []);

  const selectOtherDetail = useCallback((nextItem: MediathekResult) => {
    setPreviewItem((prev) => {
      if (prev && prev.id !== nextItem.id) {
        setPreviewHistory((h) => [...h, prev]);
      }
      return nextItem;
    });
  }, []);

  const goBackDetail = useCallback(() => {
    setPreviewHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setPreviewItem(previous);
      return h.slice(0, -1);
    });
  }, []);

  const closeDetail = useCallback(() => {
    setPreviewHistory([]);
    setPreviewItem(null);
  }, []);

  const loadBrowse = useCallback(async () => {
    const cached = getCached<BrowseRow[]>("mediathekBrowse", []);
    if (cached.length === 0) setBrowseBusy(true);
    const rows = await Promise.all(
      SUGGESTIONS.map(async (s) => {
        try {
          const res = await api.mediathekSearch({ q: s.q, channel: s.channel, limit: 18 });
          return res.results.length ? { label: s.label, items: res.results } : null;
        } catch {
          return null;
        }
      }),
    );
    const clean = rows.filter((r): r is BrowseRow => Boolean(r));
    if (clean.length > 0) {
      setCached("mediathekBrowse", clean);
      setBrowse(clean);
    }
    setBrowseBusy(false);
  }, []);

  useEffect(() => {
    void loadBrowse();
  }, [loadBrowse]);

  // Live debounced search wired directly to TopNav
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

  // Curate top 5 Hero highlights (1 standout long broadcast per broadcaster)
  const heroItems = useMemo<MediathekResult[]>(() => {
    const picks: MediathekResult[] = [];
    for (const row of browse) {
      if (picks.length >= 5) break;
      const best =
        row.items.find((i) => (i.durationSec ?? 0) >= 1500 && Boolean(i.description)) ?? row.items[0];
      if (best) picks.push(best);
    }
    return picks;
  }, [browse]);

  const activeCategoryItems = useMemo(() => {
    if (!activeCategory) return [];
    if (activeCategory === SAVED_CATEGORY) return savedItems;
    return browse.find((r) => r.label.toLowerCase() === activeCategory.toLowerCase())?.items ?? [];
  }, [activeCategory, savedItems, browse]);

  const relatedForPreview = useMemo(() => {
    if (!previewItem) return [];
    const pool = [
      ...(browse.find((r) => r.label.toLowerCase() === previewItem.channel.toLowerCase())?.items ?? []),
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
  }, [previewItem, browse, results]);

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
        kindLabel={r.channel}
        genreLabel={r.topic ?? formatBroadcastDate(r.broadcastDate)}
        actionIcon="bookmark"
        actionActive={isSaved}
        actionLabel={isSaved ? t("onWatchlist") : t("addToWatchlist")}
        onAction={() => toggleSaved(r)}
        onFooterClick={() => openDetail(r)}
        onClick={() => openDetail(r)}
      />
    );
  };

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
            <div className="grid genre-filtered-grid">{results.map(renderTile)}</div>
          ) : (
            <div className="empty-state">Keine Treffer — anderer Begriff oder Sender?</div>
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
                  <span>ARD</span>
                  <span>ZDF</span>
                  <span>arte</span>
                  <span>3sat</span>
                  <span>phoenix</span>
                  <span>KiKA</span>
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
            <div className="genre-switcher-bar" role="tablist" aria-label="Sender">
              <button
                type="button"
                role="tab"
                aria-selected={activeCategory === ""}
                className={`genre-pill${activeCategory === "" ? " active" : ""}`}
                onClick={() => setActiveCategory("")}
              >
                Alle
              </button>
              {savedItems.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === SAVED_CATEGORY}
                  className={`genre-pill${activeCategory === SAVED_CATEGORY ? " active" : ""}`}
                  onClick={() =>
                    setActiveCategory((prev) => (prev === SAVED_CATEGORY ? "" : SAVED_CATEGORY))
                  }
                >
                  Gemerkt
                </button>
              )}
              {CHANNELS.filter((c) => c.value !== "").map((c) => (
                <button
                  key={c.value}
                  type="button"
                  role="tab"
                  aria-selected={activeCategory === c.value}
                  className={`genre-pill${activeCategory === c.value ? " active" : ""}`}
                  onClick={() => setActiveCategory((prev) => (prev === c.value ? "" : c.value))}
                >
                  {c.label}
                </button>
              ))}
            </div>

            {activeCategory && (
              <section className="genre-filtered-section">
                <div className="section-title genre-filtered-head">
                  <span>{activeCategory === SAVED_CATEGORY ? "Gemerkt" : activeCategory}</span>
                  <span className="genre-filtered-count">{activeCategoryItems.length}</span>
                </div>
                {activeCategoryItems.length > 0 ? (
                  <div className="grid genre-filtered-grid">{activeCategoryItems.map(renderTile)}</div>
                ) : (
                  <div className="empty-state">Noch keine Sendungen für diesen Sender geladen.</div>
                )}
              </section>
            )}

            <div className={activeCategory ? "is-category-hidden" : undefined}>
              {savedItems.length > 0 && (
                <RailRow title="Gemerkt">{savedItems.map(renderTile)}</RailRow>
              )}

              {browse.map((row) => (
                <RailRow key={row.label} title={row.label}>
                  {row.items.map(renderTile)}
                </RailRow>
              ))}

              {browseBusy && browse.length === 0 && (
                <div className="mediathek-loading">
                  <Loader2 size={22} className="spin" />
                  <span>Sendungen werden geladen…</span>
                </div>
              )}

              {!browseBusy && browse.length === 0 && (
                <EmptyBanner
                  icon={Search}
                  title={t("mediathekTitle")}
                  text="Oben rechts nach Sendungen suchen — z. B. „Tatort“, „Maus“ oder „Kulturzeit“."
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
          onToggleSave={() => toggleSaved(previewItem)}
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
          subtitle={[playing.channel, playing.topic].filter(Boolean).join(" · ")}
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
  const [index, setIndex] = useState(0);
  const [controlsHovered, setControlsHovered] = useState(false);
  const [bgFailed, setBgFailed] = useState<Record<string, boolean>>({});
  const n = items.length;
  const safeIndex = n > 0 ? index % n : 0;
  const current = items[safeIndex];
  const paused = pausedByModal || controlsHovered || n < 2;

  useEffect(() => {
    if (index >= n && n > 0) setIndex(0);
  }, [index, n]);

  if (!current) return null;

  const isSaved = savedIds.has(current.id);
  const dateLabel = formatBroadcastDate(current.broadcastDate);

  return (
    <div
      className="banner stream-hero-banner"
      style={{ background: tintGradient(current.title) }}
    >
      <div className="hero-track is-instant" aria-hidden="true">
        <div className="hero-pane" style={{ background: tintGradient(current.title) }}>
          {!bgFailed[current.id] && (
            <img
              key={current.id}
              className="hero-pane-img"
              src={posterSrc(current)}
              alt=""
              referrerPolicy="no-referrer"
              decoding="async"
              onError={() => setBgFailed((m) => ({ ...m, [current.id]: true }))}
            />
          )}
        </div>
      </div>

      <div
        className="hero-text is-in"
        onMouseEnter={() => setControlsHovered(true)}
        onMouseLeave={() => setControlsHovered(false)}
      >
        <div className="hero-logo-wrap">
          <h1>{current.title}</h1>
        </div>
        <div className="meta-row nf-hero-meta">
          <span>{current.channel}</span>
          {current.topic && <span className="nf-hero-genre">{current.topic}</span>}
          {current.durationSec ? <span>{formatCompactDuration(current.durationSec)}</span> : null}
          {dateLabel && <span>{dateLabel}</span>}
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
            onClick={() => setIndex((i) => (i - 1 + n) % n)}
            onMouseEnter={() => setControlsHovered(true)}
            onMouseLeave={() => setControlsHovered(false)}
            aria-label="Vorherige Sendung"
          >
            <ChevronLeft size={22} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            className="hero-nav-arrow hero-nav-next"
            onClick={() => setIndex((i) => (i + 1) % n)}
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
                className={i === safeIndex ? "dot-btn active" : "dot-btn"}
                data-title={item.title}
                onClick={() => setIndex(i)}
                aria-label={item.title}
              >
                {i === safeIndex && (
                  <span
                    key={`${item.id}-${safeIndex}`}
                    className="dot-fill"
                    style={{
                      animationDuration: `${HERO_INTERVAL_MS}ms`,
                      animationPlayState: paused ? "paused" : "running",
                    }}
                    onAnimationEnd={() => {
                      if (!paused) setIndex((prev) => (prev + 1) % n);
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
  onToggleSave,
  onPlay,
  onSelectOther,
  onGoBack,
  onClose,
}: {
  item: MediathekResult;
  previousItem: MediathekResult | null;
  related: MediathekResult[];
  isSaved: boolean;
  onToggleSave: () => void;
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
              <h3>Mehr von {item.channel}</h3>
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
