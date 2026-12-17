import { Bookmark, ChevronLeft, ChevronRight, Clapperboard, Film, Info, ListVideo, MessageSquarePlus, Play, Star, Tv } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, Collection, getCached, Library, MediaItem, Playlist, Settings as AppSettings } from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import MediaCard, { coverGradient, displayTitle, itemPosterSrc, tintGradient } from "../components/MediaCard";
import { usePreviewModal } from "../components/NetflixPreviewModal";
import RailRow from "../components/RailRow";
import TopNav, { NavSection } from "../components/TopNav";
import TrailerPreview, { canPreview } from "../components/TrailerPreview";
import { formatCompactDuration } from "../format";
import { useI18n } from "../i18n";
import { useEnabledModules } from "../useSettings";
import { useWatchlist } from "../useWatchlist";

const HERO_SLIDES = 5;
const HERO_INTERVAL_MS = 14000;
// Smooth, calm Hero transition choreography:
// 1) Auto: gentle overlay fade-out (420ms) -> buttery horizontal glide (780ms) -> subtle breath (140ms)
// 2) Manual: immediate smooth glide (440ms) + soft text float-in (280ms)
const HERO_PRE_SWIPE_MS = 420;
const HERO_MOVE_MS = 780;
const HERO_POST_BEAT_MS = 140;
const HERO_FAST_MOVE_MS = 440;
const PLAYLISTS_CATEGORY = "__playlists__";

function splitGenres(genre: string | null): string[] {
  if (!genre) return [];
  return genre
    .split(/[,;/]/)
    .map((g) => g.trim())
    .filter(Boolean);
}

function matchesPlaylistTerms(item: MediaItem, csvTerms: string | null): boolean {
  const terms = (csvTerms ?? "")
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  if (terms.length === 0) return false;
  const genreParts = splitGenres(item.genre).map((g) => g.toLowerCase());
  const fullGenre = (item.genre ?? "").toLowerCase();
  const haystack = `${item.title} ${item.cleanTitle ?? ""} ${item.showName ?? ""} ${item.overview ?? ""}`.toLowerCase();
  return terms.some((t) => fullGenre === t || genreParts.includes(t) || haystack.includes(t));
}

function isSeriesItem(item: MediaItem, libTypes?: Map<string, Library["type"]>): boolean {
  if (item.seasonNumber != null || item.episodeNumber != null) return true;
  if (item.showName && item.showName.trim().length > 0) return true;
  if (libTypes && libTypes.get(item.libraryId) === "SHOWS") return true;
  return false;
}

/**
 * Collapses multiple episodes of the same series into ONE clean representative card
 * (prefers an episode with active playback progress, otherwise earliest SxxEyy).
 */
function dedupeSeries(items: MediaItem[], libTypes?: Map<string, Library["type"]>): MediaItem[] {
  const showBuckets = new Map<string, MediaItem[]>();
  const order: Array<{ kind: "movie"; item: MediaItem } | { kind: "show"; key: string }> = [];

  for (const item of items) {
    if (!isSeriesItem(item, libTypes)) {
      order.push({ kind: "movie", item });
      continue;
    }
    const key = (item.showName || item.cleanTitle || displayTitle(item)).trim().toLowerCase();
    if (!showBuckets.has(key)) {
      showBuckets.set(key, []);
      order.push({ kind: "show", key });
    }
    showBuckets.get(key)!.push(item);
  }

  const pickRepresentative = (eps: MediaItem[]): MediaItem => {
    const withProgress = eps.filter((e) => (e.progress?.[0]?.positionSec ?? 0) > 1);
    if (withProgress.length > 0) return withProgress[0];
    return [...eps].sort((a, b) => {
      const sa = a.seasonNumber ?? 999;
      const sb = b.seasonNumber ?? 999;
      if (sa !== sb) return sa - sb;
      const ea = a.episodeNumber ?? 999;
      const eb = b.episodeNumber ?? 999;
      return ea - eb;
    })[0];
  };

  return order.map((entry) =>
    entry.kind === "movie" ? entry.item : pickRepresentative(showBuckets.get(entry.key)!),
  );
}

export default function LibraryPage({ settings, section }: { settings: AppSettings; section: NavSection }) {
  const { t } = useI18n();
  const mods = useEnabledModules();
  const [searchParams, setSearchParams] = useSearchParams();
  const [libraries, setLibraries] = useState<Library[]>(() => getCached("libraries", []));
  const [allItems, setAllItems] = useState<MediaItem[]>(() => getCached("allItems", []));
  const [continueWatching, setContinueWatching] = useState<MediaItem[]>(() => getCached("continueWatching", []));
  const [recommended, setRecommended] = useState<MediaItem[]>(() => getCached("recommended", []));
  const [collections, setCollections] = useState<Collection[]>(() => getCached("collections", []));
  const [playlists, setPlaylists] = useState<Playlist[]>(() => getCached("playlists", []));
  const [seasonal, setSeasonal] = useState<{ season: { id: string; label: string } | null; items: MediaItem[] }>(() =>
    getCached("seasonal", { season: null, items: [] }),
  );
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MediaItem[]>([]);
  const [selectedGenre, setSelectedGenre] = useState<string | null>(() =>
    searchParams.get("tab") === "playlists" ? PLAYLISTS_CATEGORY : null,
  );
  const [loaded, setLoaded] = useState(() => getCached<MediaItem[]>("allItems", []).length > 0);
  const watchlist = useWatchlist();
  const playlistsTab = searchParams.get("tab") === "playlists";

  const prevSectionRef = useRef(section);
  useEffect(() => {
    if (prevSectionRef.current !== section) {
      prevSectionRef.current = section;
      setSelectedGenre(playlistsTab && mods.playlists ? PLAYLISTS_CATEGORY : null);
      return;
    }
    if (playlistsTab && mods.playlists) {
      setSelectedGenre(PLAYLISTS_CATEGORY);
    }
  }, [section, playlistsTab, mods.playlists]);

  function loadAll() {
    Promise.all([
      api.libraries().then(setLibraries),
      api.mediaItems({ sort: "addedAt", order: "desc" }).then(setAllItems),
      api.continueWatching().then(setContinueWatching),
      api.recommended().then(setRecommended),
      api.collections().then(setCollections),
      api.playlists().then(setPlaylists).catch(() => {}),
      api.seasonal().then(setSeasonal),
    ])
      .catch(() => {})
      .finally(() => setLoaded(true));
  }

  useEffect(() => {
    loadAll();
    const onFocus = () => {
      api.continueWatching().then(setContinueWatching).catch(() => {});
    };
    const onProgressCleared = (ev: Event) => {
      const ids: string[] = (ev as CustomEvent<{ ids?: string[] }>).detail?.ids ?? [];
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const strip = (list: MediaItem[]) =>
        list.map((it) => (idSet.has(it.id) ? { ...it, progress: [] } : it));
      setContinueWatching((prev) => prev.filter((i) => !idSet.has(i.id)));
      setAllItems(strip);
      setRecommended(strip);
      setSeasonal((prev) => ({ ...prev, items: strip(prev.items) }));
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("movpot:progress-cleared", onProgressCleared);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("movpot:progress-cleared", onProgressCleared);
    };
  }, []);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(
      () => api.mediaItems({ q: query.trim() }).then(setResults).catch(() => {}),
      250,
    );
    return () => window.clearTimeout(timer);
  }, [query]);


  function selectCategory(next: string | null) {
    setSelectedGenre(next);
    if (playlistsTab && next !== PLAYLISTS_CATEGORY) {
      const cleaned = new URLSearchParams(searchParams);
      cleaned.delete("tab");
      setSearchParams(cleaned, { replace: true });
    }
  }

  const libTypeMap = useMemo(() => new Map(libraries.map((l) => [l.id, l.type])), [libraries]);

  const progressLookup = useMemo(() => {
    const byId = new Map<string, number>();
    const byShow = new Map<string, number>();
    const record = (item: MediaItem) => {
      const pos = item.progress?.[0]?.positionSec ?? 0;
      if (pos <= 0) return;
      if (!byId.has(item.id)) byId.set(item.id, pos);
      if (isSeriesItem(item, libTypeMap)) {
        const key = (item.showName || item.cleanTitle || displayTitle(item)).trim().toLowerCase();
        if (!byShow.has(key)) byShow.set(key, pos);
      }
    };
    for (const item of continueWatching) record(item);
    for (const item of allItems) record(item);
    return { byId, byShow };
  }, [continueWatching, allItems, libTypeMap]);

  const withLiveProgress = (items: MediaItem[]): MediaItem[] =>
    items.map((item) => {
      if ((item.progress?.[0]?.positionSec ?? 0) > 0) return item;
      let pos = progressLookup.byId.get(item.id);
      if (pos == null && isSeriesItem(item, libTypeMap)) {
        const key = (item.showName || item.cleanTitle || displayTitle(item)).trim().toLowerCase();
        pos = progressLookup.byShow.get(key);
      }
      if (!pos) return item;
      return { ...item, progress: [{ positionSec: pos }] };
    });

  const scopedAll = useMemo(() => {
    if (section === "start") return allItems;
    if (section === "movies") return allItems.filter((i) => !isSeriesItem(i, libTypeMap));
    if (section === "series") return allItems.filter((i) => isSeriesItem(i, libTypeMap));
    return allItems;
  }, [allItems, libTypeMap, section]);

  const scoped = useMemo(() => withLiveProgress(dedupeSeries(withLiveProgress(scopedAll), libTypeMap)), [scopedAll, libTypeMap, progressLookup]);

  const scopedAllIds = useMemo(() => new Set(scopedAll.map((i) => i.id)), [scopedAll]);
  const inScopeRaw = (items: MediaItem[]) => items.filter((i) => scopedAllIds.has(i.id));
  const inScopeDeduped = (items: MediaItem[]) => withLiveProgress(dedupeSeries(withLiveProgress(inScopeRaw(items)), libTypeMap));

  const heroItems = useMemo(() => {
    const preferred = inScopeDeduped(recommended);
    const rest = scoped.filter((i) => !preferred.some((p) => p.id === i.id));
    return [...preferred, ...rest]
      .sort((a, b) => Number(canPreview(b.trailerUrl)) - Number(canPreview(a.trailerUrl)))
      .slice(0, HERO_SLIDES);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped, recommended]);

  const genreRows = useMemo(() => {
    const byGenre = new Map<string, MediaItem[]>();
    for (const item of scoped) {
      for (const g of splitGenres(item.genre)) {
        if (!byGenre.has(g)) byGenre.set(g, []);
        byGenre.get(g)!.push(item);
      }
    }
    return [...byGenre.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12);
  }, [scoped]);

  const scopedPlaylists = useMemo(() => {
    if (!mods.playlists || playlists.length === 0) return [];
    return playlists
      .map((p) => ({
        playlist: p,
        items: scoped.filter((item) => matchesPlaylistTerms(item, p.terms)),
      }))
      .filter((entry) => entry.items.length > 0);
  }, [mods.playlists, playlists, scoped]);

  const searching = query.trim().length > 0;
  const scopedContinue = inScopeRaw(continueWatching);
  const scopedRecommended = inScopeDeduped(recommended);
  const visibleResults = withLiveProgress(dedupeSeries(results.filter((r) => scopedAllIds.has(r.id)), libTypeMap));
  const activeGenreItems = useMemo(() => {
    if (!selectedGenre || selectedGenre === PLAYLISTS_CATEGORY) return [];
    return genreRows.find(([g]) => g === selectedGenre)?.[1] ?? [];
  }, [genreRows, selectedGenre]);

  return (
    <div>
      <TopNav
        siteName={settings.siteName}
        active={section}
        query={query}
        onQuery={setQuery}
        watchlistCount={watchlist.ids.size}
      />

      {searching ? (
        <div className="container search-results">
          <div className="section-title">
            {t("searchResultsFor")} „{query.trim()}“
          </div>
          {visibleResults.length > 0 ? (
            <div className="grid">
              {visibleResults.map((item) => (
                <MediaCard key={item.id} item={item} />
              ))}
            </div>
          ) : (
            <div className="empty-state" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14 }}>
              <span>{t("noSearchResults")}</span>
              {mods.requests && (
                <Link
                  to={`/me?tab=requests&title=${encodeURIComponent(query.trim())}`}
                  style={{ textDecoration: "none" }}
                >
                  <button className="primary" type="button">
                    <MessageSquarePlus size={15} />
                    <span>„{query.trim()}“ anfragen</span>
                  </button>
                </Link>
              )}
            </div>
          )}
        </div>
      ) : (
        <div>
          {heroItems.length > 0 ? (
            <Hero items={heroItems} watchlist={watchlist} libTypes={libTypeMap} />
          ) : (
            loaded && (
              <EmptyBanner
                icon={section === "movies" ? Film : section === "series" ? Tv : Clapperboard}
                title={
                  section === "movies" ? t("navMovies") : section === "series" ? t("navSeries") : settings.siteName
                }
                text={
                  section === "movies"
                    ? "Noch keine Filme verfügbar. Wende dich an den Admin oder reiche einen Wunsch ein."
                    : section === "series"
                      ? "Noch keine Serien verfügbar. Wende dich an den Admin oder reiche einen Wunsch ein."
                      : "Noch keine Titel verfügbar. Wende dich an den Admin oder reiche einen Wunsch ein."
                }
                ctaLabel={mods.requests ? "Anfrage senden" : undefined}
                ctaTo={
                  section === "movies"
                    ? "/me?tab=requests&kind=MOVIE"
                    : section === "series"
                      ? "/me?tab=requests&kind=SERIES"
                      : "/me?tab=requests"
                }
              />
            )
          )}

          <div className="container rows">
            {scopedRecommended.length > 0 && (
              <RailRow title={t("recommendedForYou")}>
                {scopedRecommended.map((item) => (
                  <MediaCard key={item.id} item={item} />
                ))}
              </RailRow>
            )}

            {(genreRows.length > 1 || mods.playlists) && (
              <div className="genre-switcher-bar" role="tablist" aria-label="Kategorien">
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedGenre === null}
                  className={`genre-pill${selectedGenre === null ? " active" : ""}`}
                  onClick={() => selectCategory(null)}
                >
                  Alle
                </button>
                {mods.playlists && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedGenre === PLAYLISTS_CATEGORY}
                    className={`genre-pill${selectedGenre === PLAYLISTS_CATEGORY ? " active" : ""}`}
                    onClick={() =>
                      selectCategory(selectedGenre === PLAYLISTS_CATEGORY ? null : PLAYLISTS_CATEGORY)
                    }
                  >
                    {t("navPlaylists")}
                  </button>
                )}
                {genreRows.map(([genre]) => (
                  <button
                    key={genre}
                    type="button"
                    role="tab"
                    aria-selected={selectedGenre === genre}
                    className={`genre-pill${selectedGenre === genre ? " active" : ""}`}
                    onClick={() => selectCategory(selectedGenre === genre ? null : genre)}
                  >
                    {genre}
                  </button>
                ))}
              </div>
            )}

            {selectedGenre === PLAYLISTS_CATEGORY && (
              <section className="genre-filtered-section">
                {scopedPlaylists.length > 0 ? (
                  scopedPlaylists.map(({ playlist, items }) => (
                    <RailRow
                      key={playlist.id}
                      title={
                        <Link
                          to={`/playlists/${playlist.id}${section !== "start" ? `?scope=${section}` : ""}`}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            color: "inherit",
                            textDecoration: "none",
                          }}
                        >
                          <ListVideo size={17} style={{ color: playlist.color }} />
                          <span>{playlist.name}</span>
                          <span className="genre-filtered-count">{items.length}</span>
                        </Link>
                      }
                    >
                      {items.map((item) => (
                        <MediaCard key={item.id} item={item} />
                      ))}
                    </RailRow>
                  ))
                ) : (
                  <div className="empty-state">
                    Noch keine Playlists für diese Ansicht verfügbar.
                  </div>
                )}
              </section>
            )}
            {selectedGenre && selectedGenre !== PLAYLISTS_CATEGORY && (
              <section className="genre-filtered-section">
                <div className="section-title genre-filtered-head">
                  <span>{selectedGenre}</span>
                  <span className="genre-filtered-count">{activeGenreItems.length}</span>
                </div>
                <div className="grid genre-filtered-grid">
                  {activeGenreItems.map((item) => (
                    <MediaCard key={item.id} item={item} />
                  ))}
                </div>
              </section>
            )}
            <div className={selectedGenre ? "is-category-hidden" : undefined}>
              {mods.history && scopedContinue.length > 0 && (
                <RailRow title={t("continueWatching")}>
                  {scopedContinue.map((item) => (
                    <MediaCard key={item.id} item={item} showProgress />
                  ))}
                </RailRow>
              )}
              {section === "start" && seasonal.season && seasonal.items.length > 0 && (
                <RailRow title={seasonal.season.label}>
                  {withLiveProgress(dedupeSeries(withLiveProgress(seasonal.items), libTypeMap)).map((item) => (
                    <MediaCard key={item.id} item={item} />
                  ))}
                </RailRow>
              )}
              {collections.length > 0 && (
                <div className="rail">
                  <div className="section-title rail-title"><span>{t("collections")}</span></div>
                  <div className="grid row rail-scroller">
                    {collections.map((c) => (
                      <Link key={c.id} className="card" to={`/collections/${c.id}`}>
                        <div className="poster" style={{ background: coverGradient(c.name) }}>
                          <div className="poster-scrim" />
                        </div>
                        <div className="card-info">
                          <div className="card-info-title">{c.name}</div>
                          <div className="card-info-meta">
                            {c._count?.items ?? 0} {t("titlesCount")}
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              {scoped.slice(0, 20).length > 0 && (
                <RailRow title={t("recentlyAdded")} className="rail-poster">
                  {scoped.slice(0, 20).map((item) => (
                    <MediaCard key={item.id} item={item} variant="poster" />
                  ))}
                </RailRow>
              )}
              {genreRows.map(([genre, items]) => (
                <RailRow key={genre} title={genre}>
                  {items.map((item) => (
                    <MediaCard key={item.id} item={item} />
                  ))}
                </RailRow>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type WatchlistApi = ReturnType<typeof useWatchlist>;

const Hero = memo(function Hero({
  items,
  watchlist,
  libTypes,
}: {
  items: MediaItem[];
  watchlist: WatchlistApi;
  libTypes: Map<string, Library["type"]>;
}) {
  const { t, lang } = useI18n();
  const mods = useEnabledModules();
  const { activeItem: modalItem, openPreview } = usePreviewModal();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [shownId, setShownId] = useState<string | null>(null);
  const [cycle, setCycle] = useState(0);
  const [heroInView, setHeroInView] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  // Single-track carousel, ID-based (never positional — `items` can
  // reorder/shrink under us when the library refetches). `track` holds
  // MEDIA ITEMS for the current animation (empty = settled on activeId);
  // holding the objects themselves makes mid-slide refetches harmless:
  // lanes keep their film and never index into the live array.
  // `shift` is the strip offset in percent; `instant` disables the
  // transition for the first frame. Text follows shownId, which flips
  // only at settle — picture and text always belong to the same film.
  // While a move runs, textOut fades the old text and the text block is
  // inert (pointer-events:none via CSS) so Play/Info cannot act on the
  // departing film mid-slide.
  const [track, setTrack] = useState<MediaItem[]>([]);
  const [shift, setShift] = useState(0);
  const [instant, setInstant] = useState(true);
  const [fastSwipe, setFastSwipe] = useState(false);
  const [animating, setAnimating] = useState(false);
  const [bgFailed, setBgFailed] = useState<Record<string, boolean>>({});
  const [logoFailed, setLogoFailed] = useState<Record<string, boolean>>({});
  const bannerRef = useRef<HTMLDivElement>(null);
  const previewTimer = useRef<number | undefined>(undefined);
  const moveTimer = useRef<number | undefined>(undefined);
  const rafRef = useRef<number[]>([]);
  const previewStallTimer = useRef<number | undefined>(undefined);
  const busyRef = useRef(false);
  const textOutTimer = useRef<number | undefined>(undefined);
  const [textPhase, setTextPhase] = useState<"in" | "out" | "hidden">("in");
  const [controlsHovered, setControlsHovered] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const itemsRef = useRef(items);
  const n = items.length;
  const firstId = items[0]?.id ?? null;
  const activeItem = (activeId && items.find((i) => i.id === activeId)) || items[0];
  const current = (shownId && items.find((i) => i.id === shownId)) || activeItem || items[0];
  const activeIndex = activeItem ? items.findIndex((i) => i.id === activeItem.id) : 0;
  const paused = !heroInView || !!modalItem || controlsHovered || (!previewReady && !previewFailed);

  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);
  useEffect(() => { itemsRef.current = items; }, [items]);

  // Keep the active film stable across refetches: if the active id
  // vanished, fall back to the first item; if none was chosen yet,
  // anchor to the first item. Same for the shown (text) film.
  useEffect(() => {
    if (!n) return;
    if (!activeId || !items.some((i) => i.id === activeId)) {
      setActiveId(firstId);
      setShownId(firstId);
    } else if (!shownId || !items.some((i) => i.id === shownId)) {
      setShownId(activeId);
    }
  }, [items, n, firstId, activeId, shownId]);

  // Stop Hero video immediately when user scrolls past the fold
  useEffect(() => {
    const el = bannerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setHeroInView(entry.isIntersecting), {
      threshold: 0.15,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const textInTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    window.clearTimeout(moveTimer.current);
    window.clearTimeout(textOutTimer.current);
    window.clearTimeout(textInTimer.current);
    window.clearTimeout(previewStallTimer.current);
    rafRef.current.forEach((id) => cancelAnimationFrame(id));
    rafRef.current = [];
  }, []);

  // Slide the strip to `toItem` in direction `dir`. The track holds the
  // actual MediaItem objects for both lanes, so a mid-slide refetch
  // (shrink/reorder) cannot crash or swap films underneath the move.
  // Forward: [from, to] starts at 0 and animates to -100%. Backward:
  // [to, from] starts at -100% (from still visible) and animates to 0.
  // The first frame is positioned without a transition, then the
  // transition is enabled — panes sit side by side the whole time, so
  // there is never a blank gap or a cross-blend.
  const slideTo = (toItem: MediaItem, dir: 1 | -1, manual = false) => {
    if (n < 2) return;
    if (busyRef.current) {
      if (!manual) return;
      // Allow manual clicks to immediately interrupt an auto-rotate pre/post wait or settle
      window.clearTimeout(moveTimer.current);
      window.clearTimeout(textOutTimer.current);
      window.clearTimeout(textInTimer.current);
      rafRef.current.forEach((id) => cancelAnimationFrame(id));
      rafRef.current = [];
      busyRef.current = false;
    }
    const list = itemsRef.current;
    const fromItem =
      (activeIdRef.current && list.find((i) => i.id === activeIdRef.current)) || list[0];
    if (!fromItem || toItem.id === fromItem.id) return;
    busyRef.current = true;
    setAnimating(true);
    setFastSwipe(manual);
    setActiveId(toItem.id);

    const runSwipe = () => {
      setTextPhase("hidden");
      setInstant(true);
      setTrack(dir === 1 ? [fromItem, toItem] : [toItem, fromItem]);
      setShift(dir === 1 ? 0 : -100);
      const moveMs = manual ? HERO_FAST_MOVE_MS : HERO_MOVE_MS;
      const raf1 = requestAnimationFrame(() => {
        const raf2 = requestAnimationFrame(() => {
          setInstant(false);
          setShift(dir === 1 ? -100 : 0);
          moveTimer.current = window.setTimeout(() => {
            setTrack([]);
            setShift(0);
            setInstant(true);
            setShownId(toItem.id);
            if (manual) {
              setCycle((c) => c + 1);
              setAnimating(false);
              busyRef.current = false;
              const raf3 = requestAnimationFrame(() => {
                setTextPhase("in");
              });
              rafRef.current.push(raf3);
            } else {
              // Brief breath on the clean new artwork before gliding infos back up
              textInTimer.current = window.setTimeout(() => {
                setCycle((c) => c + 1);
                setTextPhase("in");
                setAnimating(false);
                busyRef.current = false;
              }, HERO_POST_BEAT_MS);
            }
          }, moveMs + (manual ? 10 : 20));
        });
        rafRef.current.push(raf2);
      });
      rafRef.current.push(raf1);
    };

    if (manual) {
      runSwipe();
    } else {
      // Auto-rotate: current overlay glides quickly down & out, then slides
      setTextPhase("out");
      textOutTimer.current = window.setTimeout(runSwipe, HERO_PRE_SWIPE_MS);
    }
  };

  const move = (dir: 1 | -1, manual = false) => {
    const list = itemsRef.current;
    if (list.length < 2) return;
    const fromIdx = Math.max(
      0,
      list.findIndex((i) => i.id === activeIdRef.current),
    );
    slideTo(
      list[dir === 1 ? (fromIdx + 1) % list.length : (fromIdx - 1 + list.length) % list.length],
      dir,
      manual,
    );
  };

  const goToSlide = (next: number) => {
    if (n < 2) return;
    const fromIdx = Math.max(
      0,
      items.findIndex((i) => i.id === activeIdRef.current),
    );
    const target = ((next % n) + n) % n;
    if (target === fromIdx) {
      setCycle((c) => c + 1);
      return;
    }
    const fwd = (target - fromIdx + n) % n;
    const bwd = (fromIdx - target + n) % n;
    slideTo(items[target], fwd <= bwd ? 1 : -1, true);
  };

  // Reduced-motion fallback timer (normal motion is driven 1:1 by .dot-fill onAnimationEnd
  // so hovering/pausing freezes and resumes the progress bar and slide transition in exact lockstep).
  useEffect(() => {
    if (paused || animating || n < 2) return;
    if (typeof window === "undefined") return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!reduced) return;
    const timer = window.setTimeout(() => move(1), HERO_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [paused, animating, n, activeId, cycle]);

  // Only mount live video preview for real media files (>2 MB) or direct MP4 trailers;
  // lightweight demo clips keep their crisp HD film backdrop without blacking out.
  const canStreamHeroPreview = Number(current.sizeBytes ?? 0) > 2_000_000 || canPreview(current.trailerUrl);

  useEffect(() => {
    window.clearTimeout(previewTimer.current);
    window.clearTimeout(previewStallTimer.current);
    setShowPreview(false);
    setPreviewReady(false);
    setPreviewFailed(false);
    if (animating || modalItem || !heroInView) return;
    if (!canStreamHeroPreview) {
      setPreviewReady(true);
      return;
    }
    previewTimer.current = window.setTimeout(() => setShowPreview(true), 1400);
    previewStallTimer.current = window.setTimeout(() => setPreviewFailed(true), 6000);
    return () => {
      window.clearTimeout(previewTimer.current);
      window.clearTimeout(previewStallTimer.current);
    };
  }, [current.id, animating, modalItem, heroInView, canStreamHeroPreview]);

  // Preload both NEXT and PREVIOUS slide artworks & logos for zero-flash bidirectional swiping.
  useEffect(() => {
    if (n < 2 || animating) return;
    const indices = new Set([(activeIndex + 1) % n, (activeIndex - 1 + n) % n]);
    for (const idx of indices) {
      const target = items[idx];
      if (!target) continue;
      const im = new Image();
      im.src = itemPosterSrc(target, true);
      if (target.logoUrl) {
        const logo = new Image();
        logo.referrerPolicy = "no-referrer";
        logo.src = target.logoUrl;
      }
    }
  }, [items, n, activeIndex, animating]);

  const heroGenres = splitGenres(current.genre);
  const panes: MediaItem[] = track.length ? track : current ? [current] : [];
  return (
    <div>
      <div
        ref={bannerRef}
        className="banner"
        style={{ background: tintGradient(displayTitle(current)) }}
        onTouchStart={(e) => {
          touchStartX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const startX = touchStartX.current;
          touchStartX.current = null;
          if (startX == null || n < 2) return;
          const endX = e.changedTouches[0]?.clientX ?? startX;
          const dx = endX - startX;
          if (Math.abs(dx) > 48) move(dx < 0 ? 1 : -1, true);
        }}
      >
        {/* ONE track, panes side by side. No stacked layers, no opacity
            cross-blend between slides — the whole strip translates. */}
        <div
          className={`hero-track${instant ? " is-instant" : fastSwipe ? " is-fast" : ""}`}
          style={{ transform: `translateX(${shift}%)` }}
          aria-hidden="true"
        >
          {panes.map((item, panePos) => {
            // The shown film's pane carries the live preview. During a
            // move the OUTGOING lane is the shown film (panePos 1 forward,
            // panePos 0 backward settles onto the shown film at the end),
            // so its video stays mounted until the track collapses —
            // no video->still pop at slide start. The still under a
            // playing video is hidden instantly (no opacity transition
            // on the img), the video fades in above it.
            const isShownPane =
              track.length === 0
                ? panePos === 0
                : item.id === current.id;
            const hideStill = isShownPane && showPreview && previewReady;
            return (
              <div key={item.id} className="hero-pane" style={{ background: tintGradient(displayTitle(item)) }}>
                {!bgFailed[item.id] && (
                  <img
                    className={`hero-pane-img${hideStill ? " is-hidden" : ""}`}
                    src={itemPosterSrc(item, true)}
                    alt=""
                    decoding="async"
                    onError={() => setBgFailed((m) => ({ ...m, [item.id]: true }))}
                  />
                )}
                {isShownPane && showPreview && heroInView && !modalItem && (
                  <TrailerPreview
                    mediaId={item.id}
                    durationSec={item.durationSec}
                    muted
                    onReady={() => setPreviewReady(true)}
                    onError={() => { setPreviewReady(false); setPreviewFailed(true); }}
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* Text belongs to the settled slide only (shownId flips after
            the move), so it can never announce the wrong film. While a
            move runs the block is .is-out (faded + inert), so Play/Info
            cannot fire for the departing film mid-slide. */}
        <div
          className={`hero-text is-${textPhase}${fastSwipe ? " is-fast" : ""}`}
          onMouseEnter={() => setControlsHovered(true)}
          onMouseLeave={() => setControlsHovered(false)}
        >
          <div className="hero-logo-wrap">
            {current.logoUrl && !logoFailed[current.id] ? (
              <img
                className="hero-logo-img"
                src={current.logoUrl}
                alt={displayTitle(current)}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed((m) => ({ ...m, [current.id]: true }))}
              />
            ) : (
              <h1>{displayTitle(current)}</h1>
            )}
          </div>
          <div className="meta-row nf-hero-meta">
            <span>
              {isSeriesItem(current, libTypes)
                ? lang === "de" ? "Serie" : "Series"
                : lang === "de" ? "Film" : "Movie"}
            </span>
            {heroGenres[0] && (
              <span className="nf-hero-genre">{heroGenres[0]}</span>
            )}
            {current.year && <span>{current.year}</span>}
            {(current.durationSec ?? 0) > 0 && (
              <span>{formatCompactDuration(current.durationSec)}</span>
            )}
            {current.rating && (
              <span className="nf-hero-rating">
                <Star size={12.5} fill="currentColor" />
                <span>{current.rating.toFixed(1)}</span>
              </span>
            )}
          </div>
          <div className="banner-actions">
            <Link to={`/watch/${current.id}`} className="nf-hero-play-link">
              <button type="button" className="primary nf-hero-play">
                <Play size={18} fill="currentColor" />
                <span>{t("play")}</span>
              </button>
            </Link>
            <button
              type="button"
              className="nf-hero-info"
              onClick={() => openPreview(current)}
            >
              <Info size={17} />
              <span>{t("moreInfo")}</span>
            </button>
            {mods.watchlist && (
              <button type="button" className={`ghost nf-icon-btn${watchlist.ids.has(current.id) ? " is-active" : ""}`} onClick={() => watchlist.toggle(current)} aria-label={watchlist.ids.has(current.id) ? t("onWatchlist") : t("addToWatchlist")} title={watchlist.ids.has(current.id) ? t("onWatchlist") : t("addToWatchlist")}><Bookmark size={17} fill={watchlist.ids.has(current.id) ? "currentColor" : "none"} /></button>
            )}
          </div>
        </div>

        {n > 1 && (
          <>
            <button
              type="button"
              className="hero-nav-arrow hero-nav-prev"
              onClick={(e) => {
                move(-1, true);
                if (e.detail > 0) e.currentTarget.blur();
              }}
              onMouseEnter={() => setControlsHovered(true)}
              onMouseLeave={() => setControlsHovered(false)}
              aria-label="Vorheriger Titel"
            >
              <ChevronLeft size={22} strokeWidth={2.1} />
            </button>
            <button
              type="button"
              className="hero-nav-arrow hero-nav-next"
              onClick={(e) => {
                move(1, true);
                if (e.detail > 0) e.currentTarget.blur();
              }}
              onMouseEnter={() => setControlsHovered(true)}
              onMouseLeave={() => setControlsHovered(false)}
              aria-label="Nächster Titel"
            >
              <ChevronRight size={22} strokeWidth={2.1} />
            </button>
            <div
              className={paused || animating ? "hero-dots is-paused" : "hero-dots"}
              onMouseEnter={() => setControlsHovered(true)}
              onMouseLeave={() => setControlsHovered(false)}
            >
              {items.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === activeItem?.id ? "dot-btn active" : "dot-btn"}
                  data-title={displayTitle(item)}
                  onClick={() => goToSlide(i)}
                  aria-label={displayTitle(item)}
                >
                  {item.id === activeItem?.id && (
                    <span
                      key={`${activeItem.id}-${cycle}`}
                      className="dot-fill"
                      style={{
                        animationDuration: `${HERO_INTERVAL_MS}ms`,
                        animationPlayState: paused || animating ? "paused" : "running",
                      }}
                      onAnimationEnd={() => {
                        if (!paused && !animating && n > 1) move(1);
                      }}
                    />
                  )}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
});
