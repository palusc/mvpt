import { Bookmark, Info, Play, Star } from "lucide-react";
import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { coverGradient } from "./MediaCard";

// Reference-counted heading fade matching MediaCard so hovering a TV/Mediathek
// tile fades ONLY the heading directly overlapped by the lifted card.
const tileObscuredCounts = new WeakMap<HTMLElement, number>();

function addObscured(el: HTMLElement) {
  const next = (tileObscuredCounts.get(el) ?? 0) + 1;
  tileObscuredCounts.set(el, next);
  el.classList.add("is-obscured-by-hover");
}

function removeObscured(el: HTMLElement) {
  const next = Math.max(0, (tileObscuredCounts.get(el) ?? 1) - 1);
  tileObscuredCounts.set(el, next);
  if (next === 0) el.classList.remove("is-obscured-by-hover");
}

/**
 * Unified 16:9 tile for TV channels and Mediathek VOD, matching MediaCard's
 * exact dark-glass geometry, lift animation, hairline hover border, heading
 * fade, and market-standard 2-line tucked-in hover footer.
 */
const TileCard = memo(function TileCard({
  imageSrc,
  seed,
  logoSrc,
  coverTitle,
  badge,
  subBadge,
  progressPct,
  metaPrimary,
  metaSecondary,
  kindLabel,
  genreLabel,
  hoverTitle,
  hoverMeta,
  hoverLines,
  onClick,
  onFooterClick,
  actionIcon,
  actionActive,
  actionLabel,
  onAction,
  tileStyle,
  className,
  children,
}: {
  imageSrc?: string | null;
  seed?: string;
  logoSrc?: string | null;
  coverTitle?: string | null;
  badge?: ReactNode;
  subBadge?: ReactNode;
  progressPct?: number;
  /** Line 1 primary label (e.g. title or channel name) */
  metaPrimary?: string;
  /** Line 1 secondary tabular value (e.g. duration, date, or time) */
  metaSecondary?: string | null;
  /** Line 2 left kind/sender label (e.g. "ARD", "Live TV") */
  kindLabel?: string | null;
  /** Line 2 right descriptor (e.g. topic, rubrik, or current show) */
  genreLabel?: string | null;
  /** Legacy fallback props kept compatible with existing callers (IptvPage, YouTubePage, etc.) */
  hoverTitle?: string;
  hoverMeta?: ReactNode;
  hoverLines?: string[];
  onClick?: () => void;
  onFooterClick?: () => void;
  actionIcon?: "bookmark" | "info" | "play" | "star";
  actionActive?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  tileStyle?: CSSProperties;
  /** Extra class on the tile wrapper (e.g. "tv-compact": grows in place, footer overlays the cover). */
  className?: string;
  children?: ReactNode;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const tileRef = useRef<HTMLDivElement>(null);
  const hoverIntentTimer = useRef<number | undefined>(undefined);
  const obscuredEls = useRef<HTMLElement[]>([]);

  const showImg = Boolean(imageSrc) && !imgFailed;
  const showLogo = Boolean(logoSrc) && !logoFailed;

  const line1Primary = metaPrimary ?? hoverTitle ?? "";
  const line1Secondary = metaSecondary ?? null;
  const line2Kind = kindLabel ?? null;
  const line2Text = genreLabel ?? (hoverLines && hoverLines.length > 0 ? hoverLines.join(" · ") : null);
  const hasFooter = Boolean(line1Primary || line1Secondary || line2Kind || line2Text || hoverMeta || onAction);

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
      const growY = h * 0.065;
      const growX = w * 0.08;
      const hoverLeft = tileRect.left - growX;
      const hoverRight = tileRect.right + growX;
      const hoverTop = tileRect.top - (16 + growY + 4);
      const hoverBottom = tileRect.bottom + (growY - 16) + 52;

      const candidates = document.querySelectorAll<HTMLElement>(".rail-title > span, .section-title > span");
      const matched: HTMLElement[] = [];
      for (const span of candidates) {
        if (tile.contains(span)) continue;
        const r = span.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.bottom > hoverTop && r.top < hoverBottom && r.right > hoverLeft && r.left < hoverRight) {
          addObscured(span);
          matched.push(span);
        }
      }
      obscuredEls.current = matched;
    };
    if (immediate) apply();
    else hoverIntentTimer.current = window.setTimeout(apply, 90);
  }, []);

  useEffect(() => restoreObscured, [restoreObscured]);

  const showProgressBar = typeof progressPct === "number" && progressPct > 0;

  return (
    <div
      ref={tileRef}
      className={`card-wrap nf-tile nf-stream-tile${className ? ` ${className}` : ""}`}
      onMouseEnter={() => hideUnderlyingHeadings(false)}
      onMouseLeave={restoreObscured}
      onFocus={() => hideUnderlyingHeadings(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          restoreObscured();
        }
      }}
    >
      <div
        className="card"
        role="button"
        tabIndex={0}
        aria-label={line1Primary || coverTitle || "Abspielen"}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClick?.();
          }
        }}
      >
        <div
          className="poster"
          style={tileStyle ?? (!showImg ? { background: coverGradient(seed ?? line1Primary) } : undefined)}
        >
          {showImg && (
            <img
              className="poster-img"
              src={imageSrc!}
              alt={line1Primary || coverTitle || ""}
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
            />
          )}
          <span className="poster-cover-scrim" aria-hidden="true" />
          {children}
          {showLogo ? (
            <img
              className="poster-logo nf-stream-logo"
              src={logoSrc!}
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              loading="lazy"
              decoding="async"
              onError={() => setLogoFailed(true)}
            />
          ) : coverTitle ? (
            <span className="poster-cover-title" aria-hidden="true">
              {coverTitle}
            </span>
          ) : null}
          {badge}
          {subBadge}
          {showProgressBar && (
            <div className="poster-progress-wrap">
              <div className="progress-bar">
                <div className="fill" style={{ width: `${Math.min(100, progressPct!)}%` }} />
              </div>
            </div>
          )}
        </div>

        {hasFooter && (
          <div
            className="nf-hover-card"
            onClick={(e) => {
              if (!onFooterClick) return;
              e.preventDefault();
              e.stopPropagation();
              onFooterClick();
            }}
          >
            <div className="nf-hover-footer">
              <div className="nf-hover-info-stack">
                {(line1Primary || line1Secondary || hoverMeta) && (
                  <div className="nf-hover-meta-row">
                    {line1Primary && <span className="nf-stream-meta-title">{line1Primary}</span>}
                    {line1Secondary && <span className="nf-hover-dur">{line1Secondary}</span>}
                    {hoverMeta}
                  </div>
                )}
                {(line2Kind || line2Text) && (
                  <div className="nf-hover-genre-row">
                    {line2Kind && <span className="nf-hover-kind">{line2Kind}</span>}
                    {line2Kind && line2Text && <span className="nf-hover-sep" aria-hidden="true" />}
                    {line2Text && <span className="nf-hover-genre-text">{line2Text}</span>}
                  </div>
                )}
              </div>
              {onAction && (
                <button
                  type="button"
                  className={`nf-hover-btn nf-hover-watch${actionActive ? " is-on" : ""}`}
                  title={actionLabel}
                  aria-label={actionLabel}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onAction();
                  }}
                >
                  {actionIcon === "info" ? (
                    <Info size={14} />
                  ) : actionIcon === "star" ? (
                    <Star size={14} fill={actionActive ? "currentColor" : "none"} />
                  ) : actionIcon === "play" ? (
                    <Play size={13} fill="currentColor" style={{ marginLeft: 1 }} />
                  ) : (
                    <Bookmark size={13} fill={actionActive ? "currentColor" : "none"} />
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

export default TileCard;
