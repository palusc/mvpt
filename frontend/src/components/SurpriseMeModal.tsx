import { Film, Info, Loader2, Play, RotateCw, Shuffle, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { api, getCached, MediaItem } from "../api/client";
import { formatDuration } from "../format";
import { useI18n } from "../i18n";
import { coverGradient, displayTitle, itemPosterSrc } from "./MediaCard";
import { usePreviewModal } from "./NetflixPreviewModal";

const CARD_WIDTH = 152;
const CARD_GAP = 14;
const STEP_PX = CARD_WIDTH + CARD_GAP;
const REEL_LENGTH = 44;
const TARGET_INDEX = 35;

function pickRandom<T>(arr: T[], excludeId?: string): T {
  if (arr.length === 1) return arr[0];
  const pool = excludeId ? arr.filter((x: unknown) => (x as { id?: string })?.id !== excludeId) : arr;
  const src = pool.length > 0 ? pool : arr;
  return src[Math.floor(Math.random() * src.length)];
}

export default function SurpriseMeModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { openPreview } = usePreviewModal();

  const [catalog, setCatalog] = useState<MediaItem[]>(() => getCached<MediaItem[]>("allItems", []));
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<"all" | "movies" | "series">("all");
  const [reel, setReel] = useState<MediaItem[]>([]);
  const [picked, setPicked] = useState<MediaItem | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [landed, setLanded] = useState(false);
  const [translateX, setTranslateX] = useState(0);
  const [animateTrack, setAnimateTrack] = useState(false);

  const windowRef = useRef<HTMLDivElement>(null);
  const spinTimerRef = useRef<number | undefined>(undefined);
  const lastPickedIdRef = useRef<string | undefined>(undefined);

  // Ensure catalog is loaded when opened
  useEffect(() => {
    if (!open) return;
    if (catalog.length > 0) return;
    setLoading(true);
    api
      .mediaItems({ sort: "addedAt", order: "desc" })
      .then(setCatalog)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open, catalog.length]);

  const pool = useMemo(() => {
    // Deduplicate episodes of the same show so each series has fair odds on the wheel
    const seenShows = new Set<string>();
    const items: MediaItem[] = [];
    for (const item of catalog) {
      const isSeries = Boolean(item.showName);
      if (filter === "movies" && isSeries) continue;
      if (filter === "series" && !isSeries) continue;
      if (isSeries && item.showName) {
        const key = item.showName.toLowerCase();
        if (seenShows.has(key)) continue;
        seenShows.add(key);
      }
      items.push(item);
    }
    return items;
  }, [catalog, filter]);

  const spin = useCallback(
    (sourcePool: MediaItem[]) => {
      if (sourcePool.length === 0) {
        setReel([]);
        setPicked(null);
        setSpinning(false);
        setLanded(false);
        return;
      }

      window.clearTimeout(spinTimerRef.current);

      const winner = pickRandom(sourcePool, lastPickedIdRef.current);
      lastPickedIdRef.current = winner.id;

      const strip: MediaItem[] = [];
      for (let i = 0; i < REEL_LENGTH; i++) {
        if (i === TARGET_INDEX) {
          strip.push(winner);
        } else {
          strip.push(sourcePool[Math.floor(Math.random() * sourcePool.length)]);
        }
      }

      const containerWidth = windowRef.current?.clientWidth || 720;
      const centerOffset = containerWidth / 2 - CARD_WIDTH / 2;
      // Subtle organic jitter inside the winning card frame (+/- 6px)
      const jitter = (Math.random() - 0.5) * 12;
      const startOffset = centerOffset - 2 * STEP_PX;
      const endOffset = centerOffset - TARGET_INDEX * STEP_PX + jitter;

      setReel(strip);
      setPicked(winner);
      setLanded(false);
      setSpinning(true);
      setAnimateTrack(false);
      setTranslateX(startOffset);

      // Next paint: kick off smooth deceleration animation
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setAnimateTrack(true);
          setTranslateX(endOffset);
        });
      });

      spinTimerRef.current = window.setTimeout(() => {
        setSpinning(false);
        setLanded(true);
      }, 2850);
    },
    [],
  );

  // Trigger initial spin when modal opens or filter changes
  useEffect(() => {
    if (!open) return;
    if (pool.length > 0) {
      spin(pool);
    } else {
      setReel([]);
      setPicked(null);
      setLanded(false);
      setSpinning(false);
    }
    return () => window.clearTimeout(spinTimerRef.current);
  }, [open, pool, spin]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="surprise-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={t("surpriseMe")}>
      <div className={`surprise-modal${landed ? " is-landed" : ""}`} onClick={(e) => e.stopPropagation()}>
        {picked && (
          <div
            className="surprise-ambient"
            aria-hidden="true"
            style={{ backgroundImage: `url(${itemPosterSrc(picked)})`, opacity: landed ? 1 : 0 }}
          />
        )}
        <div className="surprise-header">
          <div className="surprise-title-wrap">
            <Shuffle size={18} style={{ color: "var(--accent)" }} />
            <h2>Überrasch mich</h2>
          </div>

          <div className="surprise-header-right">
            <div className="party-filter-tabs" role="tablist" aria-label="Auswahl filtern">
              <button
                type="button"
                role="tab"
                aria-selected={filter === "all"}
                className={`party-filter-tab${filter === "all" ? " active" : ""}`}
                onClick={() => setFilter("all")}
              >
                Alle
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === "movies"}
                className={`party-filter-tab${filter === "movies" ? " active" : ""}`}
                onClick={() => setFilter("movies")}
              >
                Filme
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filter === "series"}
                className={`party-filter-tab${filter === "series" ? " active" : ""}`}
                onClick={() => setFilter("series")}
              >
                Serien
              </button>
            </div>

            <button type="button" className="surprise-close-btn" onClick={onClose} aria-label="Schließen">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Animated Cover Roulette Window */}
        <div className="surprise-reel-shell">
          <div className="surprise-reel-window" ref={windowRef}>
            {loading ? (
              <div className="surprise-empty">
                <Loader2 size={28} className="spin" />
              </div>
            ) : pool.length === 0 ? (
              <div className="surprise-empty">
                <Film size={24} />
                <span>Keine Titel in dieser Kategorie gefunden.</span>
              </div>
            ) : (
              <>
                <div className="surprise-center-frame" aria-hidden="true" />
                <div
                  className={`surprise-reel-track${animateTrack ? " animating" : ""}`}
                  style={{ transform: `translate3d(${translateX}px, 0, 0)` }}
                >
                  {reel.map((m, idx) => {
                    const isWinner = landed && idx === TARGET_INDEX;
                    return (
                      <div
                        key={`${m.id}-${idx}`}
                        className={`surprise-reel-card${isWinner ? " winner" : ""}${landed && !isWinner ? " dim" : ""}`}
                        style={{ background: coverGradient(displayTitle(m)) }}
                      >
                        <img
                          src={itemPosterSrc(m)}
                          alt={displayTitle(m)}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = "none";
                          }}
                        />
                        <div className="surprise-reel-card-shade" />
                        <span className="surprise-reel-card-label">{m.showName || displayTitle(m)}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="surprise-edge-fade left" aria-hidden="true" />
                <div className="surprise-edge-fade right" aria-hidden="true" />
              </>
            )}
          </div>
        </div>

        {/* Result Details & Actions (NEVER auto-plays!) */}
        <div className="surprise-result">
          {spinning ? (
            <div className="surprise-spinning-status">
              <span className="surprise-dots" aria-label="Wird ausgelost"><i /><i /><i /></span>
            </div>
          ) : landed && picked ? (
            <div className="surprise-picked-wrap">
              <div className="surprise-picked-info">
                <span className="surprise-picked-kicker">{picked.showName ? "Serie" : "Film"}</span>
                <h3>{picked.showName || displayTitle(picked)}</h3>
                <div className="surprise-picked-meta">
                  {picked.year && <span>{picked.year}</span>}
                  {picked.year && picked.genre && <span aria-hidden="true">·</span>}
                  {picked.genre && <span>{picked.genre}</span>}
                  {(picked.year || picked.genre) && picked.durationSec && <span aria-hidden="true">·</span>}
                  {picked.durationSec && <span>{formatDuration(picked.durationSec)}</span>}
                </div>
                {picked.overview && <p className="surprise-picked-overview">{picked.overview}</p>}
              </div>

              <div className="surprise-actions">
                <button
                  type="button"
                  className="primary surprise-play-btn"
                  onClick={() => {
                    onClose();
                    navigate(`/watch/${picked.id}`);
                  }}
                >
                  <Play size={17} fill="currentColor" />
                  <span>Abspielen</span>
                </button>
                <button type="button" className="surprise-spin-btn" onClick={() => spin(pool)}>
                  <RotateCw size={16} />
                  <span>Nochmal drehen</span>
                </button>
                <button
                  type="button"
                  className="surprise-details-btn"
                  onClick={() => {
                    onClose();
                    openPreview(picked);
                  }}
                >
                  <Info size={16} />
                  <span>Details</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
