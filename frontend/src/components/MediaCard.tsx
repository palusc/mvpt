import { Bookmark, Star, X } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getToken, MediaItem } from "../api/client";
import { formatCompactDuration } from "../format";
import { useI18n } from "../i18n";
import { usePreviewModal } from "./NetflixPreviewModal";
import { useWatchlist } from "../useWatchlist";

// Reference-counted heading fade so rapid mouse sweeps across adjacent tiles
// never race or strip the hidden class while the next tile is still hovering.
const obscuredRefCounts = new WeakMap<HTMLElement, number>();

function addObscured(el: HTMLElement) {
  const next = (obscuredRefCounts.get(el) ?? 0) + 1;
  obscuredRefCounts.set(el, next);
  el.classList.add("is-obscured-by-hover");
}

function removeObscured(el: HTMLElement) {
  const next = Math.max(0, (obscuredRefCounts.get(el) ?? 1) - 1);
  obscuredRefCounts.set(el, next);
  if (next === 0) el.classList.remove("is-obscured-by-hover");
}

export function coverGradient(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 42) % 360;
  return `linear-gradient(150deg, hsl(${hue} 65% 22%), hsl(${hue2} 55% 12%) 70%)`;
}

/** Page/hero tint derived from a title seed — replaces flat grey backgrounds
 *  with a whisper of the film's own colour (coverGradient's hue family). */
export function tintGradient(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = hash % 360;
  const hue2 = (hue + 42) % 360;
  return `radial-gradient(120% 90% at 78% 8%, hsl(${hue} 42% 20% / 0.5), transparent 58%), radial-gradient(90% 70% at 8% 96%, hsl(${hue2} 38% 17% / 0.38), transparent 62%), var(--bg)`;
}

export function episodeCode(item: MediaItem): string | null {
  if (item.seasonNumber == null || item.episodeNumber == null) return null;
  const s = String(item.seasonNumber).padStart(2, "0");
  const e = String(item.episodeNumber).padStart(2, "0");
  return `S${s}E${e}`;
}

/** Human title for UI: TMDB/API clean title when we have one, never the raw release filename. */
export function displayTitle(item: MediaItem): string {
  const clean = item.cleanTitle?.trim();
  if (clean && !/^[a-z0-9]{2,12}-[a-z0-9]/i.test(clean)) return clean;
  let t = (clean || item.title)
    .trim()
    .replace(/\[[^\]]{1,40}\]/g, " ")
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/^(?:stars|sparks|geckos|amiable|rovers|ntb|flux|yify|yts|rarbg|etrg|fgt|evo|cmrg|psa|qxr|tigole|subsplease|horriblesubs)-/i, "")
    .replace(/-[A-Za-z0-9]{2,12}$/, "");
  const epHit = t.match(/^(.*?)\s*[.\-_\s]+(?:[sS]\d{1,2}\s*[eE]\d{1,3}|[eE][pP]?\.?\d{1,3})\b/);
  if (epHit && epHit[1].trim().length >= 2) t = epHit[1];
  const yearHit = [...t.matchAll(/\(?\b(?:19|20)\d{2}\)?/g)].find((m) => (m.index ?? 0) > 0);
  if (yearHit) t = t.slice(0, yearHit.index);
  t = t
    .replace(/\b(1080p|720p|2160p|480p|4k|uhd|x264|x265|h26[45]|hevc|av1|10bit|8bit|hdr10?|dolby|web-?dl|webrip|bluray|blu-?ray|brrip|bdrip|remux|dvdrip|hdtv|dts|ac3|eac3|atmos|aac|opus|flac|german|deutsch|english|eng|subbed|dubbed|dual|multi|dl|proper|repack|extended|uncut|unrated|yify|yts|rarbg|fu[nm]|ntb|cmrg|psa|evo|hq|stars)\b/gi, " ")
    .replace(/[._]+/g, " ")
    .replace(/\s*-\s*$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return t || item.title;
}

/** True when a stored overview is actually a release filename, not prose — hide it. */
export function isJunkOverview(item: MediaItem): boolean {
  const o = item.overview?.trim();
  if (!o) return false;
  if (/\.[a-z0-9]{2,4}$/i.test(o)) return true;
  if (/[._][a-z0-9._-]{2,}/i.test(o) && /\b(19|20)\d{2}\b/.test(o) && /\b(1080p|720p|2160p|x264|x265|bluray|blu-?ray|web-?dl|opus|german|dl)\b/i.test(o)) return true;
  return /^[A-Za-z0-9._-]+$/.test(o) && o.includes(".") && o.length > 25;
}

export function itemPosterSrc(item: MediaItem, preferBackdrop = false): string {
  if (preferBackdrop && item.backdropUrl) return item.backdropUrl;
  if (item.posterUrl) return item.posterUrl;
  const token = getToken();
  return `/api/media/${item.id}/poster${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

const MediaCard = memo(function MediaCard({
  item,
  onRemove,
  removeLabel,
  variant = "landscape",
  showProgress = false,
}: {
  item: MediaItem;
  onRemove?: (item: MediaItem) => void;
  removeLabel?: string;
  variant?: "landscape" | "poster";
  showProgress?: boolean;
}) {
  const { t, lang } = useI18n();
  const { openPreview } = usePreviewModal();
  const watchlist = useWatchlist();

  const pos = item.progress?.[0]?.positionSec ?? 0;
  const dur = item.durationSec ?? 0;
  const pct = pos > 0 && dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
  const hasStarted = pos > 0;
  const showBar = showProgress && pct > 0;
  const showStartedBadge = !showBar && hasStarted;
  const ringPct = Math.max(18, Math.min(100, pct > 0 ? pct : 25));
  const ringCircumference = 2 * Math.PI * 10;
  const ringOffset = ringCircumference * (1 - ringPct / 100);
  const startedLabel = pct > 0 ? `Bereits angefangen (${Math.round(pct)}%)` : "Bereits angefangen";

  const [imgFailed, setImgFailed] = useState(false);
  const [posterFallback, setPosterFallback] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [holdingRemove, setHoldingRemove] = useState(false);
  const holdTimer = useRef<number | undefined>(undefined);
  const hoverIntentTimer = useRef<number | undefined>(undefined);
  const tileRef = useRef<HTMLDivElement>(null);
  const obscuredEls = useRef<HTMLElement[]>([]);

  const isPoster = variant === "poster";
  const isSeries =
    item.seasonNumber != null ||
    item.episodeNumber != null ||
    Boolean(item.showName && item.showName.trim().length > 0);
  const mediaTypeLabel = isSeries
    ? lang === "de" ? "Serie" : "Series"
    : lang === "de" ? "Film" : "Movie";
  const ep = showProgress && pos > 0 ? episodeCode(item) : null;
  const title = displayTitle(item);
  const imgSrc = isPoster
    ? posterFallback
      ? itemPosterSrc(item, true)
      : itemPosterSrc(item, false)
    : itemPosterSrc(item, true);
  const showLogo = Boolean(item.logoUrl) && !logoFailed;
  const genreText = item.genre
    ? item.genre
        .split(/[,/·|]+/)
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 2)
        .join(", ")
    : "";

  const restoreObscured = useCallback(() => {
    window.clearTimeout(hoverIntentTimer.current);
    for (const el of obscuredEls.current) {
      removeObscured(el);
    }
    obscuredEls.current = [];
  }, []);

  const hideUnderlyingHeadings = useCallback((immediate = false) => {
    window.clearTimeout(hoverIntentTimer.current);
    const apply = () => {
      for (const el of obscuredEls.current) {
        removeObscured(el);
      }
      obscuredEls.current = [];

      const tile = tileRef.current;
      if (!tile) return;
      const tileRect = tile.getBoundingClientRect();
      const w = tileRect.width;
      const h = tileRect.height;

      let hoverLeft: number;
      let hoverRight: number;
      let hoverTop: number;
      let hoverBottom: number;

      if (isPoster) {
        // Portrait cards scale(1.055) + translateY(-8px) with footer tucked inside the poster
        const growY = h * 0.0275;
        const growX = w * 0.055;
        hoverLeft = tileRect.left - growX;
        hoverRight = tileRect.right + growX;
        hoverTop = tileRect.top - (8 + growY + 4);
        hoverBottom = tileRect.bottom + Math.max(0, growY - 8) + 4;
      } else {
        // Landscape cards scale(1.13) + translateY(-16px) + external hover footer (~48px * 1.13)
        const growY = h * 0.065;
        const growX = w * 0.08;
        hoverLeft = tileRect.left - growX;
        hoverRight = tileRect.right + growX;
        hoverTop = tileRect.top - (16 + growY + 4);
        hoverBottom = tileRect.bottom + (growY - 16) + 52;
      }

      const candidates = document.querySelectorAll<HTMLElement>(".rail-title > span, .section-title > span");
      const matched: HTMLElement[] = [];
      for (const span of candidates) {
        if (tile.contains(span)) continue;
        const r = span.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const verticalOverlap = r.bottom > hoverTop && r.top < hoverBottom;
        const horizontalOverlap = r.right > hoverLeft && r.left < hoverRight;
        if (verticalOverlap && horizontalOverlap) {
          addObscured(span);
          matched.push(span);
        }
      }
      obscuredEls.current = matched;
    };
    if (immediate) {
      apply();
    } else {
      hoverIntentTimer.current = window.setTimeout(apply, 90);
    }
  }, [isPoster]);

  useEffect(() => restoreObscured, [restoreObscured]);

  function startHoldRemove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!onRemove || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setHoldingRemove(true);
    window.clearTimeout(holdTimer.current);
    holdTimer.current = window.setTimeout(() => {
      setHoldingRemove(false);
      onRemove(item);
    }, 750);
  }

  function cancelHoldRemove(e?: React.PointerEvent<HTMLButtonElement>) {
    if (e) e.stopPropagation();
    window.clearTimeout(holdTimer.current);
    setHoldingRemove(false);
  }

  function handleCardClick(e: React.MouseEvent<HTMLAnchorElement>) {
    if (showProgress) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    openPreview(item, showProgress);
  }

  const hoverInfoStack = (
    <div className="nf-hover-info-stack">
      {(item.rating || item.year || dur > 0) && (
        <div className="nf-hover-meta-row">
          {item.rating && (
            <span className="nf-hover-score">
              <Star size={11} fill="currentColor" />
              <span>{item.rating.toFixed(1)}</span>
            </span>
          )}
          {item.year && <span className="nf-hover-year">{item.year}</span>}
          {dur > 0 && <span className="nf-hover-dur">{formatCompactDuration(dur)}</span>}
        </div>
      )}
      <div className="nf-hover-genre-row">
        <span className="nf-hover-kind">{mediaTypeLabel}</span>
        {genreText && (
          <>
            <span className="nf-hover-sep" aria-hidden="true" />
            <span className="nf-hover-genre-text">{genreText}</span>
          </>
        )}
      </div>
    </div>
  );

  if (isPoster) {
    const showFallbackTitle = imgFailed || posterFallback;
    return (
      <div
        ref={tileRef}
        className="card-wrap nf-tile nf-poster-tile"
        onMouseEnter={() => hideUnderlyingHeadings(false)}
        onMouseLeave={restoreObscured}
        onFocus={() => hideUnderlyingHeadings(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            restoreObscured();
          }
        }}
      >
        <Link className="card" to={`/watch/${item.id}`} aria-label={title} onClick={handleCardClick}>
          <div
            className={`poster nf-editorial-poster${showBar ? " has-progress" : ""}`}
            style={imgFailed ? { background: coverGradient(title) } : undefined}
          >
            {!imgFailed && (
              <img
                className="poster-img nf-editorial-img"
                src={imgSrc}
                alt={title}
                referrerPolicy="no-referrer"
                loading="lazy"
                decoding="async"
                onError={() => {
                  if (!posterFallback && item.backdropUrl) {
                    setPosterFallback(true);
                  } else {
                    setImgFailed(true);
                  }
                }}
              />
            )}
            <span className="nf-editorial-scrim" aria-hidden="true" />
            {showStartedBadge && (
              <span className="nf-started-badge" title={startedLabel} aria-label={startedLabel}>
                <svg className="nf-started-ring" viewBox="0 0 24 24" aria-hidden="true">
                  <circle className="nf-started-track" cx="12" cy="12" r="10" />
                  <circle
                    className="nf-started-arc"
                    cx="12"
                    cy="12"
                    r="10"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={ringOffset}
                  />
                  <polygon className="nf-started-play" points="10.2,8.6 15.6,12 10.2,15.4" />
                </svg>
              </span>
            )}
            {showFallbackTitle && (
              <div className="nf-editorial-fallback-head" aria-hidden="true">
                {showLogo ? (
                  <img
                    className="nf-editorial-logo"
                    src={item.logoUrl!}
                    alt=""
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setLogoFailed(true)}
                  />
                ) : (
                  <span className="nf-editorial-title">{title}</span>
                )}
              </div>
            )}

            <div
              className="nf-editorial-footer"
              title="Infos anzeigen"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                openPreview(item, showProgress);
              }}
            >
              {hoverInfoStack}
              <button
                type="button"
                className={`nf-hover-btn nf-hover-watch${watchlist.ids.has(item.id) ? " is-on" : ""}`}
                title={watchlist.ids.has(item.id) ? t("onWatchlist") : t("addToWatchlist")}
                aria-label={watchlist.ids.has(item.id) ? t("onWatchlist") : t("addToWatchlist")}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void watchlist.toggle(item);
                }}
              >
                <Bookmark size={13} fill={watchlist.ids.has(item.id) ? "currentColor" : "none"} />
              </button>
            </div>

            {showBar && (
              <div className="poster-progress-wrap">
                <div className="progress-bar">
                  <div className="fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            )}
          </div>
        </Link>
      </div>
    );
  }

  return (
    <div
      ref={tileRef}
      className="card-wrap nf-tile"
      onMouseEnter={() => hideUnderlyingHeadings(false)}
      onMouseLeave={restoreObscured}
      onFocus={() => hideUnderlyingHeadings(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          restoreObscured();
        }
      }}
    >
      <Link
        className="card"
        to={`/watch/${item.id}`}
        aria-label={title}
        onClick={handleCardClick}
      >
        <div
          className={`poster${ep ? " has-ep-badge" : ""}`}
          style={imgFailed ? { background: coverGradient(title) } : undefined}
        >
          {!imgFailed && (
            <img
              className="poster-img"
              src={imgSrc}
              alt={title}
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
            />
          )}
          <span className="poster-cover-scrim" aria-hidden="true" />
          {showLogo ? (
            <img
              className="poster-logo"
              src={item.logoUrl!}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <span className="poster-cover-title" aria-hidden="true">
              {title}
            </span>
          )}
          {ep && <span className="poster-ep-badge">{ep}</span>}
          {showStartedBadge && (
            <span className="nf-started-badge" title={startedLabel} aria-label={startedLabel}>
              <svg className="nf-started-ring" viewBox="0 0 24 24" aria-hidden="true">
                <circle className="nf-started-track" cx="12" cy="12" r="10" />
                <circle
                  className="nf-started-arc"
                  cx="12"
                  cy="12"
                  r="10"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                />
                <polygon className="nf-started-play" points="10.2,8.6 15.6,12 10.2,15.4" />
              </svg>
            </span>
          )}

          {/* Frameless Hold-to-Remove X Icon anchored inside poster so it scales with the card */}
          {onRemove && (
            <button
              type="button"
              className={`card-remove-btn${holdingRemove ? " holding" : ""}`}
              title={`${removeLabel ?? t("removeFromContinue")} (gedrückt halten)`}
              aria-label={`${removeLabel ?? t("removeFromContinue")} — gedrückt halten`}
              onPointerDown={startHoldRemove}
              onPointerUp={cancelHoldRemove}
              onPointerLeave={cancelHoldRemove}
              onPointerCancel={cancelHoldRemove}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <svg className="card-remove-ring" viewBox="0 0 28 28" aria-hidden="true">
                <circle cx="14" cy="14" r="12.5" />
              </svg>
              <X size={14} strokeWidth={2.3} />
            </button>
          )}

          {showBar && (
            <div className="poster-progress-wrap">
              <div className="progress-bar">
                <div className="fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
        </div>

        <div
          className="nf-hover-card"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openPreview(item, showProgress);
          }}
        >
          <div className="nf-hover-footer">
            {hoverInfoStack}
            <button
              type="button"
              className={`nf-hover-btn nf-hover-watch${watchlist.ids.has(item.id) ? " is-on" : ""}`}
              title={watchlist.ids.has(item.id) ? t("onWatchlist") : t("addToWatchlist")}
              aria-label={watchlist.ids.has(item.id) ? t("onWatchlist") : t("addToWatchlist")}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void watchlist.toggle(item);
              }}
            >
              <Bookmark size={13} fill={watchlist.ids.has(item.id) ? "currentColor" : "none"} />
            </button>
          </div>
        </div>
      </Link>
    </div>
  );
});

export default MediaCard;
