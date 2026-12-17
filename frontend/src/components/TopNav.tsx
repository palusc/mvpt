import {
  ArrowLeftRight,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  ListVideo,
  MessageSquarePlus,
  Search,
  Settings,
  Shuffle,
  UserCircle,
  Users,
  MonitorPlay as YoutubeIcon,
  X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { clearToken, getSession } from "../api/client";
import { useI18n } from "../i18n";
import { useEnabledModules } from "../useSettings";
import { getProfileAvatarStyle, ProfileAvatarContent } from "./ProfileAvatar";

const SurpriseMeModal = lazy(() => import("./SurpriseMeModal"));

export type NavSection = "start" | "movies" | "series" | "live" | "playlists" | "youtube" | "mediathek" | "iptv" | "photos" | "tv";

export default function TopNav({
  active,
  query,
  onQuery,
  watchlistCount,
  searchPlaceholder,
}: {
  siteName?: string;
  active?: NavSection;
  query?: string;
  onQuery?: (q: string) => void;
  watchlistCount?: number;
  searchPlaceholder?: string;
}) {
  const navigate = useNavigate();
  const { t } = useI18n();
  const mods = useEnabledModules();
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [surpriseOpen, setSurpriseOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchExpanded = Boolean(searchOpen || query);
  // Search always covers the area you are in: Filme & Serien on Start/Filme/Serien, TV on TV, Mediathek on Mediathek.
  const placeholder =
    searchPlaceholder ??
    (active === "tv" || active === "live" || active === "iptv"
      ? t("searchPlaceholderTv")
      : active === "mediathek"
        ? t("searchPlaceholderMediathek")
        : t("searchPlaceholder"));

  // Slim top bar: Playlists live inside the category pills on Start, Filme, and Serien.
  const sections: { key: NavSection; label: string; to: string }[] = [
    { key: "start", label: t("navStart"), to: "/" },
    ...(mods.movies ? [{ key: "movies" as const, label: t("navMovies"), to: "/movies" }] : []),
    ...(mods.series ? [{ key: "series" as const, label: t("navSeries"), to: "/series" }] : []),
    ...((mods.liveTv || mods.iptv || mods.mediathek)
      ? [{ key: "tv" as const, label: t("navTv"), to: "/tv" }]
      : []),
    ...(mods.mediathek ? [{ key: "mediathek" as const, label: t("navMediathek"), to: "/mediathek" }] : []),
  ];

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);

  function switchProfile() {
    clearToken();
    setMenuOpen(false);
    navigate("/profiles");
  }

  function openSurpriseRoulette() {
    setMenuOpen(false);
    setMoreOpen(false);
    setSurpriseOpen(true);
  }

  function openSearch() {
    setSearchOpen(true);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  }

  return (
    <>
      <div className={scrolled ? "topbar scrolled" : "topbar"}>
        <div className="profile" ref={menuRef}>
          {(() => {
            const session = getSession();
            const displayName = session?.name || "P";
            const { bg } = getProfileAvatarStyle(displayName, session?.avatar);
            return (
              <>
                <button
                  className="round topnav-avatar-btn"
                  style={{ background: bg }}
                  onClick={() => {
                    setMenuOpen((o) => {
                      if (o) setMoreOpen(false);
                      return !o;
                    });
                  }}
                  title={t("profileTitle")}
                  aria-label={t("profileTitle")}
                >
                  <ProfileAvatarContent name={displayName} avatar={session?.avatar} iconSize={18} />
                </button>
                {menuOpen && (
                  <div className="profile-menu">
                    <div className="profile-head-row">
                      <div className="profile-head-id">
                        <span className="profile-name">{session?.name}</span>
                      </div>
                      <button
                        type="button"
                        className="profile-switch-btn"
                        onClick={switchProfile}
                        title="Profil wechseln"
                        aria-label="Profil wechseln"
                      >
                        <ArrowLeftRight size={14} />
                      </button>
                    </div>

                    <div className="menu-divider" />

                    <Link to="/me" onClick={() => setMenuOpen(false)}>
                      <UserCircle size={15} />
                      <span>{t("mySpace")}</span>
                    </Link>
                    {mods.watchlist && (
                      <Link to="/me?tab=watchlist" onClick={() => setMenuOpen(false)}>
                        <Bookmark size={15} />
                        <span>{t("watchlist")}</span>
                        {watchlistCount ? <span className="profile-menu-count">{watchlistCount}</span> : null}
                      </Link>
                    )}
                    <Link to="/?tab=playlists" onClick={() => setMenuOpen(false)}>
                      <ListVideo size={15} />
                      <span>{t("navPlaylists")}</span>
                    </Link>
                    {mods.surpriseMe && (
                      <button type="button" className="menu-item" onClick={openSurpriseRoulette}>
                        <Shuffle size={15} />
                        <span>{t("surpriseMe")}</span>
                      </button>
                    )}

                    <div className="menu-divider" />

                    <button
                      type="button"
                      className="menu-item profile-more-toggle"
                      aria-expanded={moreOpen}
                      onClick={() => setMoreOpen((v) => !v)}
                    >
                      <span>Mehr</span>
                      {moreOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>

                    {moreOpen && (
                      <div className="profile-more-box">
                        {mods.youtube && (
                          <Link to="/youtube" onClick={() => setMenuOpen(false)}>
                            <YoutubeIcon size={15} />
                            <span>{t("navYouTube")}</span>
                          </Link>
                        )}
                        {mods.photos && (
                          <Link to="/photos" onClick={() => setMenuOpen(false)}>
                            <ImageIcon size={15} />
                            <span>{t("navPhotos")}</span>
                          </Link>
                        )}
                        {mods.watchParty && (
                          <Link to="/party" onClick={() => setMenuOpen(false)}>
                            <Users size={15} />
                            <span>Watch Party</span>
                          </Link>
                        )}
                        {mods.requests && (
                          <Link to="/me?tab=requests" onClick={() => setMenuOpen(false)}>
                            <MessageSquarePlus size={15} />
                            <span>Wunsch / Anfrage</span>
                          </Link>
                        )}

                        {(mods.youtube || mods.photos || mods.watchParty || mods.requests) && (
                          <div className="menu-divider" />
                        )}
                        <a href="/admin" onClick={() => setMenuOpen(false)}>
                          <Settings size={15} />
                          <span>{t("management")}</span>
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </>
            );
          })()}
        </div>
        <div className="nav-links">
          {sections.map((s) => (
            <Link
              key={s.key}
              to={s.to}
              className={active === s.key ? "active" : ""}
            >
              {s.label}
            </Link>
          ))}
        </div>
        <div className="topbar-actions">
          {onQuery && (
            <div className={searchExpanded ? "search open" : "search"}>
              <button
                type="button"
                className="round"
                onClick={openSearch}
                title={t("searchTitle")}
                aria-label={t("searchTitle")}
              >
                <Search size={20} />
              </button>
              <input
                ref={searchInputRef}
                tabIndex={searchExpanded ? 0 : -1}
                aria-hidden={!searchExpanded}
                placeholder={placeholder}
                value={query ?? ""}
                onChange={(e) => onQuery(e.target.value)}
                onBlur={() => {
                  if (!query) setSearchOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    onQuery("");
                    setSearchOpen(false);
                    searchInputRef.current?.blur();
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="Suche löschen"
                  title="Suche löschen"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onQuery("");
                    setSearchOpen(false);
                    searchInputRef.current?.blur();
                  }}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {surpriseOpen && (
        <Suspense fallback={null}>
          <SurpriseMeModal open={surpriseOpen} onClose={() => setSurpriseOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
