import {
  ArrowLeft,
  Bookmark,
  Clapperboard,
  Layers,
  Play,
  RotateCcw,
  Star,
  ThumbsDown,
  ThumbsUp,
  Users,
  X,
} from "lucide-react";
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, EpisodesResponse, MediaItem } from "../api/client";
import { formatDuration } from "../format";
import { useI18n } from "../i18n";
import { useEnabledModules } from "../useSettings";
import { useWatchlist } from "../useWatchlist";
import { coverGradient, displayTitle, episodeCode, isJunkOverview, itemPosterSrc } from "./MediaCard";
import PersonAvatar from "./PersonAvatar";
import TrailerPlayer from "./TrailerPlayer";
import { canPreview, youtubeId } from "./TrailerPreview";

interface PreviewContextValue {
  activeItem: MediaItem | null;
  openPreview: (item: MediaItem, fromContinue?: boolean) => void;
  closePreview: () => void;
}

const PreviewContext = createContext<PreviewContextValue>({
  activeItem: null,
  openPreview: () => {},
  closePreview: () => {},
});

export function usePreviewModal() {
  return useContext(PreviewContext);
}

export function PreviewModalProvider({ children }: { children: ReactNode }) {
  const [activeItem, setActiveItem] = useState<MediaItem | null>(null);
  const [history, setHistory] = useState<MediaItem[]>([]);
  const [fromContinue, setFromContinue] = useState(false);

  const openPreview = useCallback((item: MediaItem, fromCont = false) => {
    setFromContinue(fromCont);
    setHistory([]);
    setActiveItem(item);
  }, []);

  const selectOther = useCallback((nextItem: MediaItem) => {
    setActiveItem((prev) => {
      if (prev && prev.id !== nextItem.id) {
        setHistory((h) => [...h, prev]);
      }
      return nextItem;
    });
  }, []);

  const goBack = useCallback(() => {
    setHistory((h) => {
      if (h.length === 0) return h;
      const previous = h[h.length - 1];
      setActiveItem(previous);
      return h.slice(0, -1);
    });
  }, []);

  const closePreview = useCallback(() => {
    setHistory([]);
    setActiveItem(null);
  }, []);

  return (
    <PreviewContext.Provider value={{ activeItem, openPreview, closePreview }}>
      {children}
      {activeItem && (
        <NetflixPreviewModal
          initialItem={activeItem}
          fromContinue={fromContinue}
          previousItem={history.length > 0 ? history[history.length - 1] : null}
          onSelectOther={selectOther}
          onGoBack={goBack}
          onClose={closePreview}
        />
      )}
    </PreviewContext.Provider>
  );
}

function NetflixPreviewModal({
  initialItem,
  fromContinue,
  previousItem,
  onSelectOther,
  onGoBack,
  onClose,
}: {
  initialItem: MediaItem;
  fromContinue: boolean;
  previousItem: MediaItem | null;
  onSelectOther: (item: MediaItem) => void;
  onGoBack: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const mods = useEnabledModules();
  const watchlist = useWatchlist();
  const backdropRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  const [item, setItem] = useState<MediaItem>(initialItem);
  const [episodesData, setEpisodesData] = useState<EpisodesResponse>({
    showName: null,
    episodes: [],
    nextEpisode: null,
  });
  const [selectedSeason, setSelectedSeason] = useState<number | null>(initialItem.seasonNumber ?? null);
  const [similar, setSimilar] = useState<MediaItem[]>([]);
  const [posterFailed, setPosterFailed] = useState(false);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [castOpen, setCastOpen] = useState(false);
  const [clearingProgress, setClearingProgress] = useState(false);
  const seasonTabsRef = useRef<HTMLDivElement>(null);
  const [seasonPill, setSeasonPill] = useState<{ left: number; width: number } | null>(null);

  useEffect(() => {
    setItem(initialItem);
    setSelectedSeason(initialItem.seasonNumber ?? null);
    setPosterFailed(false);
    setTrailerOpen(false);
    setCastOpen(false);
    // Scroll immediately back to the top whenever switching to another title or navigating back
    if (backdropRef.current) backdropRef.current.scrollTop = 0;
    if (modalRef.current) modalRef.current.scrollTop = 0;
    let alive = true;

    api
      .mediaItem(initialItem.id)
      .then((full) => {
        if (alive) {
          setItem(full);
          if (full.seasonNumber != null) setSelectedSeason(full.seasonNumber);
        }
      })
      .catch(() => {});

    api
      .mediaEpisodes(initialItem.id)
      .then((res) => {
        if (alive) {
          setEpisodesData(res);
          const defaultSeason =
            initialItem.seasonNumber ??
            res.episodes.find((e) => e.id === initialItem.id)?.seasonNumber ??
            res.episodes[0]?.seasonNumber ??
            1;
          setSelectedSeason(defaultSeason);
        }
      })
      .catch(() => {
        if (alive) setEpisodesData({ showName: null, episodes: [], nextEpisode: null });
      });

    api
      .similar(initialItem.id)
      .then(async (sim) => {
        if (!alive) return;
        const currentShowKey = (initialItem.showName ?? initialItem.cleanTitle ?? displayTitle(initialItem))
          .trim()
          .toLowerCase();
        const isCurrentShow = Boolean(
          initialItem.showName || initialItem.seasonNumber != null || initialItem.episodeNumber != null,
        );
        const dedupeList = (list: MediaItem[]) => {
          const seenShows = new Set<string>(isCurrentShow ? [currentShowKey] : []);
          const out: MediaItem[] = [];
          for (const x of list) {
            if (x.id === initialItem.id) continue;
            const isEp = Boolean(x.showName || x.seasonNumber != null || x.episodeNumber != null);
            if (isEp) {
              const k = (x.showName ?? x.cleanTitle ?? displayTitle(x)).trim().toLowerCase();
              if (seenShows.has(k)) continue;
              seenShows.add(k);
            }
            out.push(x);
            if (out.length >= 6) break;
          }
          return out;
        };

        const cleanedSim = dedupeList(sim);
        if (cleanedSim.length > 0) {
          setSimilar(cleanedSim);
        } else {
          const libItems = await api.mediaItems({ libraryId: initialItem.libraryId, sort: "addedAt", order: "desc" });
          if (alive) setSimilar(dedupeList(libItems));
        }
      })
      .catch(() => {
        if (alive) setSimilar([]);
      });

    return () => {
      alive = false;
    };
  }, [initialItem]);

  // Lock body scroll & close on Escape (trailer closes first)
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (trailerOpen) return setTrailerOpen(false);
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, trailerOpen]);

  async function startRoom() {
    const room = await api.createRoom(item.id);
    onClose();
    navigate(`/room/${room.code}`);
  }

  function playItem(targetId: string) {
    onClose();
    navigate(`/watch/${targetId}`);
  }

  function restartItem(targetId: string) {
    onClose();
    navigate(`/watch/${targetId}?restart=1`);
  }

  const [hiddenFromContinue, setHiddenFromContinue] = useState(false);

  async function clearFromContinue() {
    if (clearingProgress) return;
    setClearingProgress(true);
    const ids = Array.from(
      new Set([
        item.id,
        ...episodesData.episodes
          .filter((ep) => (ep.progress?.[0]?.positionSec ?? 0) > 0)
          .map((ep) => ep.id),
      ]),
    );
    setHiddenFromContinue(true);
    window.dispatchEvent(new CustomEvent("movpot:continue-hidden", { detail: { ids } }));
    try {
      await Promise.all(ids.map((id) => api.hideFromContinue(id).catch(() => {})));
    } finally {
      setClearingProgress(false);
    }
  }

  const inWatchlist = watchlist.ids.has(item.id);
  const resumeSec = item.progress?.[0]?.positionSec ?? 0;
  const hasAnyProgress =
    resumeSec > 1 ||
    episodesData.episodes.some((ep) => (ep.progress?.[0]?.positionSec ?? 0) > 1);
  const itemDurationSec = item.durationSec ?? 0;
  const hasResumeProgress = resumeSec > 1 && itemDurationSec > 0;
  const resumePct = hasResumeProgress ? Math.min(100, (resumeSec / itemDurationSec) * 100) : 0;
  const remainingSec = hasResumeProgress ? Math.max(0, itemDurationSec - resumeSec) : 0;
  const epBadge = episodeCode(item);
  const hasTrailer = canPreview(item.trailerUrl);
  const ytId = item.trailerUrl ? youtubeId(item.trailerUrl) : null;
  const title = displayTitle(item);
  const genres = item.genre
    ? item.genre
        .split(/[,;/]/)
        .map((g) => g.trim())
        .filter(Boolean)
    : [];
  const creditNames = item.credits
    ? (item.credits.split(/\s*·\s*/).find((part) => /^Mit\s+/i.test(part.trim())) ?? "")
        .replace(/^\s*Mit\s+/i, "")
        .split(/\s*,\s*/)
        .filter(Boolean)
    : [];
  // Fallback when the library has no TMDB cast list yet: still offer the expandable cast row from the credit line.
  const cast = item.cast && item.cast.length > 0
    ? item.cast
    : creditNames.map((name) => ({ id: null, name, character: null, profileUrl: null }));
  // Extract only non-actor credits (e.g. "Regie: ..." / "Von: ...") so actors are NEVER duplicated below Besetzung.
  const creatorCredit = item.credits
    ? item.credits
        .split(/\s*·\s*/)
        .filter((part) => !/^Mit\s+/i.test(part.trim()))
        .join(" · ")
        .trim()
    : "";

  // Group episodes automatically by season number
  const isSeries = episodesData.episodes.length > 1;
  const seasons = Array.from(
    new Set(episodesData.episodes.map((e) => e.seasonNumber ?? 1)),
  ).sort((a, b) => a - b);
  const activeSeason =
    selectedSeason != null && seasons.includes(selectedSeason)
      ? selectedSeason
      : seasons[0] ?? 1;
  const visibleEpisodes =
    seasons.length > 1
      ? episodesData.episodes.filter((e) => (e.seasonNumber ?? 1) === activeSeason)
      : episodesData.episodes;

  useEffect(() => {
    const wrap = seasonTabsRef.current;
    if (!wrap || seasons.length <= 1) {
      setSeasonPill(null);
      return;
    }
    const updatePill = () => {
      const btn = wrap.querySelector<HTMLButtonElement>(".nf-season-tab.active");
      if (!btn) return;
      setSeasonPill({ left: btn.offsetLeft, width: btn.offsetWidth });
    };
    updatePill();
    const ro = new ResizeObserver(updatePill);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [activeSeason, seasons.length]);

  return (
    <div ref={backdropRef} className="nf-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={title}>
      <div ref={modalRef} className="nf-modal" onClick={(e) => e.stopPropagation()}>
        {/* Top 16:9 Live Preview Hero */}
        <div className="nf-hero" style={{ background: coverGradient(title) }}>
          {!posterFailed && (
            <img
              className="nf-hero-bg"
              src={itemPosterSrc(item, true)}
              alt=""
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
            {item.logoUrl ? (
              <img
                className="nf-hero-logo"
                src={item.logoUrl}
                alt={title}
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = "none";
                }}
              />
            ) : (
              <h2 className="nf-hero-title">{title}</h2>
            )}
            <div className="nf-hero-actions">
              <button type="button" className="primary nf-play-btn" onClick={() => playItem(item.id)}>
                <Play size={18} fill="currentColor" />
                <span>{resumeSec > 1 ? t("continueWatching") : t("play")}</span>
                {isSeries && resumeSec > 1 && epBadge && <span className="nf-play-ep">{epBadge}</span>}
                {hasResumeProgress && remainingSec > 30 && <span className="nf-play-left">{formatDuration(remainingSec)}</span>}
                {hasResumeProgress && (
                  <span className="nf-play-progress" aria-hidden="true">
                    <span style={{ width: `${resumePct}%` }} />
                  </span>
                )}
              </button>
              {resumeSec > 1 && (
                <button
                  type="button"
                  className="ghost nf-icon-btn"
                  onClick={() => restartItem(item.id)}
                  aria-label="Von vorn starten"
                  title="Von vorn starten"
                >
                  <RotateCcw size={17} />
                </button>
              )}
              {hasTrailer && (
                <button type="button" className="ghost nf-icon-btn" onClick={() => setTrailerOpen(true)} aria-label={t("trailer")} title={t("trailer")}><Clapperboard size={17} /></button>
              )}
              {mods.watchlist && (
                <button type="button" className={`ghost nf-icon-btn${inWatchlist ? " is-active" : ""}`} onClick={() => watchlist.toggle(item)} aria-label={inWatchlist ? t("onWatchlist") : t("addToWatchlist")} title={inWatchlist ? t("onWatchlist") : t("addToWatchlist")}><Bookmark size={17} fill={inWatchlist ? "currentColor" : "none"} /></button>
              )}
              {fromContinue && hasAnyProgress && !hiddenFromContinue && (
                <button
                  type="button"
                  className="ghost nf-icon-btn"
                  onClick={clearFromContinue}
                  disabled={clearingProgress}
                  aria-label={t("removeFromContinue")}
                  title={t("removeFromContinue")}
                >
                  <X size={17} />
                </button>
              )}
            </div>
            <div className="nf-hero-actions nf-hero-actions-right">
              <button
                type="button"
                className={`ghost nf-icon-btn${watchlist.ratings.get(item.id) === 1 ? " is-active" : ""}`}
                onClick={() => void watchlist.rate(item, 1)}
                aria-label={t("likeTitle")}
                title={t("likeTitle")}
              >
                <ThumbsUp size={17} fill={watchlist.ratings.get(item.id) === 1 ? "currentColor" : "none"} />
              </button>
              <button
                type="button"
                className={`ghost nf-icon-btn${watchlist.ratings.get(item.id) === -1 ? " is-active" : ""}`}
                onClick={() => void watchlist.rate(item, -1)}
                aria-label={t("dislikeTitle")}
                title={t("dislikeTitle")}
              >
                <ThumbsDown size={17} fill={watchlist.ratings.get(item.id) === -1 ? "currentColor" : "none"} />
              </button>
              {mods.watchParty && (
                <button type="button" className="ghost nf-icon-btn" onClick={startRoom} aria-label={t("watchTogether")} title={t("watchTogether")}><Users size={17} /></button>
              )}
            </div>
          </div>
        </div>

        {/* Metadata Body */}
        <div className="nf-body">
          <div className={`nf-info-grid${genres.length > 0 || item.collection || cast.length > 0 || creatorCredit || (item.originalTitle && item.originalTitle !== title) ? "" : " single"}`}>
            <div className="nf-info-main">
              <div className="nf-meta-line">
                {item.rating && (
                  <span className="nf-rating">
                    <Star size={13} fill="currentColor" />
                    <span>{item.rating.toFixed(1)}</span>
                    <span className="nf-rating-max">/10</span>
                  </span>
                )}
                {item.year && <span>{item.year}</span>}
                {isSeries ? (
                  <span>
                    {seasons.length === 1
                      ? `${episodesData.episodes.length} Folgen`
                      : `${seasons.length} Staffeln`}
                  </span>
                ) : (
                  <>
                    {epBadge && <span className="nf-badge accent">{epBadge}</span>}
                    {(item.durationSec ?? 0) > 0 && <span>{formatDuration(item.durationSec)}</span>}
                  </>
                )}
                {item.width && item.height && (
                  <span className="nf-badge">{item.height >= 2160 ? "4K" : item.height >= 720 ? "HD" : "SD"}</span>
                )}
              </div>
              {item.overview && !isJunkOverview(item) && <p className="nf-overview">{item.overview}</p>}
              {!cast.length && item.credits && <p className="nf-credits">{item.credits}</p>}
            </div>

            {(genres.length > 0 || item.collection || cast.length > 0 || creatorCredit || (item.originalTitle && item.originalTitle !== title)) && (
              <div className="nf-info-side">
                {cast.length > 0 && (
                  <div className="nf-side-row nf-side-cast">
                    <span className="nf-side-label">{t("cast")}:</span>
                    <span className="nf-side-val">
                      {cast.slice(0, 6).map((p, idx) => (
                        <span key={`${p.name}-${idx}`}>
                          {idx > 0 && ", "}
                          <button
                            type="button"
                            className="nf-inline-link"
                            onClick={() => {
                              onClose();
                              navigate(`/person/${encodeURIComponent(p.name)}`);
                            }}
                          >
                            {p.name}
                          </button>
                        </span>
                      ))}
                      {cast.length > 0 && (
                        <>
                          {" "}
                          <button
                            type="button"
                            className="nf-inline-link"
                            aria-expanded={castOpen}
                            onClick={() => setCastOpen((v) => !v)}
                          >
                            {castOpen ? "weniger" : "mehr"}
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                )}
                {creatorCredit && (
                  <div className="nf-side-row">
                    <span className="nf-side-label">{creatorCredit}</span>
                  </div>
                )}
                {item.originalTitle && item.originalTitle !== title && (
                  <div className="nf-side-row">
                    <span className="nf-side-label">{t("originalTitle")}:</span>
                    <span className="nf-side-val">{item.originalTitle}</span>
                  </div>
                )}
                {genres.length > 0 && (
                  <div className="nf-side-row nf-side-genres">
                    <span className="nf-side-label">Genres:</span>
                    <span className="nf-side-val nf-genre-text">{genres.join(", ")}</span>
                  </div>
                )}
                {item.collection && (
                  <div className="nf-side-row">
                    <span className="nf-side-label">Reihe:</span>
                    <Link
                      to={`/collections/${item.collection.id}`}
                      onClick={onClose}
                      style={{ color: "var(--accent)", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
                    >
                      <Layers size={13} />
                      <span>{item.collection.name}</span>
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Cast & Crew Avatar Strip */}
          {cast.length > 0 && castOpen && (
            <div className="nf-section nf-cast-section">
              <div className="nf-cast-row">
                {cast.map((person, i) => (
                  <button
                    key={`${person.id ?? person.name}-${i}`}
                    type="button"
                    className="nf-cast-card nf-cast-link"
                    title={`${person.name} – Profil öffnen`}
                    onClick={() => {
                      onClose();
                      navigate(`/person/${encodeURIComponent(person.name)}`);
                    }}
                  >
                    <PersonAvatar name={person.name} photoUrl={person.profileUrl} />
                    <div className="nf-cast-name">{person.name}</div>
                    {person.character && <div className="nf-cast-role">{person.character}</div>}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Series Episodes List with automatic Season detection */}
          {episodesData.episodes.length > 1 && (
            <div className="nf-section">
              <div className="nf-ep-header">
                <h3>
                  {t("episodes")}
                  {seasons.length === 1 && <span className="nf-ep-season-tag">Staffel {seasons[0]}</span>}
                </h3>
                {seasons.length > 1 && (
                  <div ref={seasonTabsRef} className="nf-season-tabs" role="tablist" aria-label="Staffeln">
                    {seasonPill && (
                      <span
                        className="nf-season-pill"
                        aria-hidden="true"
                        style={{
                          transform: `translate3d(${seasonPill.left}px, 0, 0)`,
                          width: `${seasonPill.width}px`,
                        }}
                      />
                    )}
                    {seasons.map((s) => (
                      <button
                        key={s}
                        type="button"
                        role="tab"
                        aria-selected={activeSeason === s}
                        className={`nf-season-tab${activeSeason === s ? " active" : ""}`}
                        onClick={() => setSelectedSeason(s)}
                      >
                        Staffel {s}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div key={activeSeason} className="nf-ep-list nf-ep-list-enter">
                {visibleEpisodes.map((ep, idx) => {
                  const isCurr = ep.id === item.id;
                  const epNum = ep.episodeNumber ?? idx + 1;
                  const epPos = ep.progress?.[0]?.positionSec ?? 0;
                  const epPct = epPos > 0 && ep.durationSec ? Math.min(100, (epPos / ep.durationSec) * 100) : 0;
                  const epOverviewFirst = ep.overview?.split(/\s*[—–]\s*/)[0]?.trim();
                  const hasDistinctSubtitle = Boolean(
                    epOverviewFirst && epOverviewFirst.length < 64 && ep.overview?.includes("—"),
                  );
                  const epDesc =
                    ep.overview && ep.overview.includes("—")
                      ? ep.overview.split(/\s*—\s*/).slice(1).join(" — ").trim()
                      : ep.overview;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      className={isCurr ? "nf-ep-row active" : "nf-ep-row"}
                      onClick={() => playItem(ep.id)}
                    >
                      <div className="nf-ep-thumb" style={{ background: coverGradient(displayTitle(ep)) }}>
                        <img
                          src={ep.gallery?.[0] || itemPosterSrc(ep, true)}
                          alt=""
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            const imgEl = e.currentTarget as HTMLImageElement;
                            const fallback = itemPosterSrc(ep, true);
                            if (imgEl.src !== fallback) {
                              imgEl.src = fallback;
                            } else {
                              imgEl.style.display = "none";
                            }
                          }}
                        />
                        <span className="nf-ep-play">
                          <Play size={14} fill="currentColor" style={{ marginLeft: 1 }} />
                        </span>
                        {epPct > 0 && (
                          <span className="nf-ep-bar">
                            <span style={{ width: `${epPct}%` }} />
                          </span>
                        )}
                      </div>
                      <div className="nf-ep-text">
                        <div className="nf-ep-top">
                          <span className="nf-ep-title-line">
                            {hasDistinctSubtitle ? (
                              <>
                                <span className="nf-ep-title-num">{epNum}.</span>
                                <strong>{epOverviewFirst}</strong>
                              </>
                            ) : (
                              <strong>Folge {epNum}</strong>
                            )}
                            {isCurr && <span className="nf-ep-curr-tag">Aktuell</span>}
                          </span>
                          {(ep.durationSec ?? 0) > 0 && (
                            <span className="nf-ep-dur">{formatDuration(ep.durationSec)}</span>
                          )}
                        </div>
                        {epDesc && !isJunkOverview(ep) && <p>{epDesc}</p>}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* More Like This Grid */}
          {similar.length > 0 && (
            <div className="nf-section">
              <h3>{t("moreLikeThis")}</h3>
              <div className="nf-more-grid">
                {similar.map((s) => {
                  const sTitle = displayTitle(s);
                  const sGenres = s.genre
                    ? s.genre
                        .split(/[,;/]/)
                        .map((g) => g.trim())
                        .filter(Boolean)
                        .slice(0, 2)
                    : [];
                  const sMeta = [s.year ? String(s.year) : null, ...sGenres].filter(Boolean).join(" · ");
                  return (
                    <div key={s.id} className="nf-more-card" role="button" tabIndex={0} onClick={() => onSelectOther(s)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectOther(s); } }}>
                      <div className="nf-more-thumb" style={{ background: coverGradient(sTitle) }}>
                        <img
                          className="nf-more-thumb-img"
                          src={itemPosterSrc(s, true)}
                          alt={sTitle}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = "none";
                          }}
                        />
                        <span className="nf-more-thumb-scrim" aria-hidden="true" />
                        {s.logoUrl && (
                          <img
                            className="nf-more-thumb-logo"
                            src={s.logoUrl}
                            alt=""
                            aria-hidden="true"
                            referrerPolicy="no-referrer"
                            loading="lazy"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = "none";
                            }}
                          />
                        )}
                      </div>
                      <div className="nf-more-body">
                        <div className="nf-more-line">
                          <strong className="nf-more-title">{sTitle}</strong>
                          {sMeta && <span className="nf-more-meta">{sMeta}</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Trailer in our own player (no YouTube chrome) */}
        {trailerOpen && hasTrailer && (
          <TrailerPlayer
            youtubeId={ytId}
            directUrl={ytId ? null : item.trailerUrl}
            title={title}
            onClose={() => setTrailerOpen(false)}
          />
        )}
      </div>
    </div>
  );
}
