import {
  Bookmark,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Play,
  Radio,
  Tv,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  api,
  Channel,
  ChannelNow,
  getCached,
  IptvChannel,
  IptvSource,
  setCached,
  Settings as AppSettings,
} from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import { coverGradient, tintGradient } from "../components/MediaCard";
import RailRow from "../components/RailRow";
import StreamPlayer from "../components/StreamPlayer";
import TileCard from "../components/TileCard";
import TopNav from "../components/TopNav";
import { formatClock, formatCompactDuration } from "../format";
import { useI18n } from "../i18n";
import { useEnabledModules } from "../useSettings";
import { useWatchlist } from "../useWatchlist";

const HERO_INTERVAL_MS = 14000;
const TV_FAVS_KEY = "movpot_tv_favorites";
const FAVORITES_CATEGORY = "__favorites__";

/** Rubriken in Anzeige-Reihenfolge; groupName/Name werden darauf abgebildet. */
const RUBRIK_ORDER = [
  "Nachrichten",
  "Sport",
  "Filme & Serien",
  "Musik",
  "Wissen & Doku",
  "Kinder",
  "Unterhaltung",
  "International",
] as const;
type Rubrik = (typeof RUBRIK_ORDER)[number] | "Sonstige";

const RUBRIK_KEYWORDS: { rubrik: Rubrik; words: string[] }[] = [
  { rubrik: "Nachrichten", words: ["news", "nachricht", "tagesschau", "heute", "welt", "n-tv", "ntv", "phoenix"] },
  { rubrik: "Sport", words: ["sport", "fußball", "fussball", "sky", "eurosport", "dazn"] },
  { rubrik: "Filme & Serien", words: ["film", "serie", "kino", "movie", "tele 5", "zdfneo", "neo"] },
  { rubrik: "Musik", words: ["musik", "music", "viva", "mtv"] },
  { rubrik: "Wissen & Doku", words: ["doku", "wissen", "arte", "3sat", "geschichte", "natur", "geo", "alpha"] },
  { rubrik: "Kinder", words: ["kinder", "kids", "junior", "kika", "nick", "cartoon"] },
  { rubrik: "Unterhaltung", words: ["show", "comedy", "unterhalt", "vox", "rtl", "prosieben", "sat.1", "kabel"] },
  { rubrik: "International", words: ["international", "english", "usa", "uk", "france", "italia"] },
];

function rubrikFor(name: string, groupName: string | null): Rubrik {
  const g = groupName?.trim().toLowerCase();
  if (g) {
    for (const r of RUBRIK_ORDER) if (g === r.toLowerCase()) return r;
  }
  const hay = `${groupName ?? ""} ${name}`.toLowerCase();
  for (const { rubrik, words } of RUBRIK_KEYWORDS) {
    if (words.some((w) => hay.includes(w))) return rubrik;
  }
  return "Sonstige";
}

function loadTvFavorites(): string[] {
  try {
    const raw = localStorage.getItem(TV_FAVS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveTvFavorites(ids: string[]) {
  try {
    localStorage.setItem(TV_FAVS_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

type TvHeroSlide =
  | {
      key: string;
      kind: "live";
      channel: Channel;
      now: ChannelNow | undefined;
    }
  | {
      key: string;
      kind: "iptv";
      channel: IptvChannel;
      rubrik: Rubrik;
    };

/**
 * TV page unified with Start/Filme/Serien:
 * - TopNav integrated search (no inline banner search bar)
 * - Full-bleed dark-glass Live TV Hero carousel with Play, Program/Info, & Favorite
 * - Zero-reload category pills (Alle, Favoriten, Rubriken) with cached rails
 * - Unified TileCard hover lift & 2-line market-standard footer
 * - Cinema dark-glass StreamPlayer & Channel Detail Modal
 */
export default function TvPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const mods = useEnabledModules();
  const navigate = useNavigate();
  const watchlist = useWatchlist();

  // --- pseudo-live channels -------------------------------------------------
  const [channels, setChannels] = useState<Channel[]>(() => getCached("channels", []));
  const [nowByChannel, setNowByChannel] = useState<Record<string, ChannelNow>>(() =>
    getCached("channelsNow", {}),
  );

  useEffect(() => {
    if (!mods.liveTv) return;
    api
      .channels()
      .then(async (list) => {
        setChannels(list);
        const entries = await Promise.all(
          list.filter((c) => c.onAir).map(async (c) => [c.slug, await api.channelNow(c.slug)] as const),
        );
        const map = Object.fromEntries(entries);
        setCached("channelsNow", map);
        setNowByChannel(map);
      })
      .catch(() => {});
  }, [mods.liveTv]);

  // --- IPTV senders ---------------------------------------------------------
  const [sources, setSources] = useState<IptvSource[]>(() => getCached("iptvSources", []));
  const [sourceId, setSourceId] = useState<string>(() => {
    const cached = getCached<IptvSource[]>("iptvSources", []);
    return cached[0]?.id ?? "";
  });
  const [iptvChannels, setIptvChannels] = useState<IptvChannel[]>(() => {
    const cachedSources = getCached<IptvSource[]>("iptvSources", []);
    const firstId = cachedSources[0]?.id;
    return firstId ? getCached(`iptvChannels:${firstId}`, []) : [];
  });
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [busy, setBusy] = useState(() => {
    const cachedSources = getCached<IptvSource[]>("iptvSources", []);
    const firstId = cachedSources[0]?.id;
    const cachedCh = firstId ? getCached<IptvChannel[]>(`iptvChannels:${firstId}`, []) : [];
    return cachedCh.length === 0;
  });
  const [playing, setPlaying] = useState<IptvChannel | null>(null);
  const [previewChannel, setPreviewChannel] = useState<Channel | null>(null);
  const [favIds, setFavIds] = useState<string[]>(loadTvFavorites);

  const favSet = useMemo(() => new Set(favIds), [favIds]);

  const toggleFav = useCallback((id: string) => {
    setFavIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      saveTvFavorites(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!mods.iptv) {
      setBusy(false);
      return;
    }
    api
      .iptvSources()
      .then((list) => {
        setSources(list);
        if (list.length > 0) {
          setSourceId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0].id));
        } else {
          setBusy(false);
        }
      })
      .catch(() => setBusy(false));
  }, [mods.iptv]);

  useEffect(() => {
    if (!sourceId || !mods.iptv) {
      setIptvChannels([]);
      return;
    }
    const cached = getCached<IptvChannel[]>(`iptvChannels:${sourceId}`, []);
    if (cached.length > 0) {
      setIptvChannels(cached);
      setBusy(false);
    } else {
      setBusy(true);
    }
    api
      .iptvChannels({ sourceId })
      .then((list) => {
        setCached(`iptvChannels:${sourceId}`, list);
        setIptvChannels(list);
      })
      .catch(() => {
        if (cached.length === 0) setIptvChannels([]);
      })
      .finally(() => setBusy(false));
  }, [sourceId, mods.iptv]);

  const byRubrik = useMemo(() => {
    const map = new Map<Rubrik, IptvChannel[]>();
    for (const c of iptvChannels) {
      const r = rubrikFor(c.name, c.groupName);
      const arr = map.get(r);
      if (arr) arr.push(c);
      else map.set(r, [c]);
    }
    const ordered: { rubrik: Rubrik; items: IptvChannel[] }[] = [];
    for (const r of RUBRIK_ORDER) {
      const items = map.get(r);
      if (items?.length) ordered.push({ rubrik: r, items });
    }
    const rest = map.get("Sonstige");
    if (rest?.length) ordered.push({ rubrik: "Sonstige", items: rest });
    return ordered;
  }, [iptvChannels]);

  const favoriteChannels = useMemo(
    () => iptvChannels.filter((c) => favSet.has(c.id)),
    [iptvChannels, favSet],
  );

  // Build Hero slides from live channels + top IPTV senders
  const heroSlides = useMemo<TvHeroSlide[]>(() => {
    const slides: TvHeroSlide[] = [];
    if (mods.liveTv) {
      for (const ch of channels.filter((c) => c.onAir).slice(0, 3)) {
        slides.push({ key: `live-${ch.id}`, kind: "live", channel: ch, now: nowByChannel[ch.slug] });
      }
    }
    if (mods.iptv && iptvChannels.length > 0) {
      // Hero shows recognisable channels: skip shopping/religious/unsorted lists and logo-less rows.
      const heroOk = (c: IptvChannel) =>
        Boolean(c.logoUrl) && !/shop|relig|legislative|undefined|adult|xxx/i.test(c.groupName ?? "");
      const byRubrik = (c: IptvChannel) => RUBRIK_ORDER.indexOf(rubrikFor(c.name, c.groupName) as (typeof RUBRIK_ORDER)[number]);
      const pool = iptvChannels.filter((c) => !favSet.has(c.id) && heroOk(c));
      // One standout per rubric first so the hero is varied (news, sport, films, …).
      const picked: IptvChannel[] = [];
      const usedRubrik = new Set<number>();
      for (const c of pool) {
        const r = byRubrik(c);
        if (r < 0 || usedRubrik.has(r)) continue;
        usedRubrik.add(r);
        picked.push(c);
      }
      const prioritized = [...favoriteChannels, ...picked, ...pool];
      const seen = new Set<string>();
      for (const ch of prioritized) {
        if (slides.length >= 5) break;
        if (seen.has(ch.id)) continue;
        seen.add(ch.id);
        slides.push({
          key: `iptv-${ch.id}`,
          kind: "iptv",
          channel: ch,
          rubrik: rubrikFor(ch.name, ch.groupName),
        });
      }
    }
    return slides;
  }, [mods.liveTv, mods.iptv, channels, nowByChannel, iptvChannels, favoriteChannels, favSet]);

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;

  const searchLiveMatches = useMemo(() => {
    if (!searching || !mods.liveTv) return [];
    return channels.filter((c) => {
      const nowTitle = nowByChannel[c.slug]?.current?.item.title ?? "";
      return `${c.name} ${c.description ?? ""} ${nowTitle}`.toLowerCase().includes(q);
    });
  }, [searching, mods.liveTv, channels, nowByChannel, q]);

  const searchIptvMatches = useMemo(() => {
    if (!searching || !mods.iptv) return [];
    return iptvChannels.filter((c) => `${c.name} ${c.groupName ?? ""}`.toLowerCase().includes(q));
  }, [searching, mods.iptv, iptvChannels, q]);

  const activeCategoryItems = useMemo(() => {
    if (!activeCategory) return [];
    if (activeCategory === FAVORITES_CATEGORY) return favoriteChannels;
    return byRubrik.find((r) => r.rubrik === activeCategory)?.items ?? [];
  }, [activeCategory, favoriteChannels, byRubrik]);

  const hasTvContent = (mods.liveTv && channels.length > 0) || (mods.iptv && iptvChannels.length > 0);

  const renderLiveTile = (channel: Channel) => {
    const now = nowByChannel[channel.slug];
    const progressPct =
      now?.current?.item.durationSec && now.current.item.durationSec > 0
        ? Math.min(100, (now.current.positionSec / now.current.item.durationSec) * 100)
        : 0;
    const currentTitle = now?.current?.item.title ?? channel.description ?? null;
    const nextHint = now?.next ? `Ab ${formatClock(now.next.startsAt)}` : null;

    return (
      <TileCard
        key={channel.id}
        seed={channel.name}
        tileStyle={{
          background: `radial-gradient(circle at 22% 18%, ${channel.color}50, rgba(10,11,16,0.96) 76%)`,
          opacity: channel.onAir ? 1 : 0.55,
        }}
        badge={
          channel.onAir ? (
            <span className="nf-live-corner">
              <span className="live-pulse-ring" />
              <span>{t("liveBadge")}</span>
            </span>
          ) : undefined
        }
        progressPct={channel.onAir ? progressPct : 0}
        metaPrimary={channel.name}
        metaSecondary={nextHint}
        kindLabel={channel.onAir ? "Live TV" : t("offAirSeason")}
        genreLabel={currentTitle}
        actionIcon="info"
        actionLabel={t("moreInfo")}
        onAction={() => setPreviewChannel(channel)}
        onFooterClick={() => setPreviewChannel(channel)}
        onClick={() => (channel.onAir ? navigate(`/live/${channel.slug}`) : setPreviewChannel(channel))}
      >
        <span className="tv-tile-channel" style={{ color: channel.color }}>
          <Radio size={24} style={{ opacity: 0.92 }} />
          <span>{channel.name}</span>
        </span>
      </TileCard>
    );
  };

  const renderIptvTile = (c: IptvChannel, rubrikLabel?: string) => {
    const rubrik = rubrikLabel ?? rubrikFor(c.name, c.groupName);
    const isFav = favSet.has(c.id);
    return (
      <TileCard
        key={c.id}
        seed={c.name}
        logoSrc={c.logoUrl}
        tileStyle={{
          background: coverGradient(c.name),
        }}
        badge={
          <span className="nf-live-corner">
            <span className="live-pulse-ring" />
            <span>LIVE</span>
          </span>
        }
        metaPrimary={c.name}
        kindLabel="Live TV"
        genreLabel={rubrik}
        actionIcon="bookmark"
        actionActive={isFav}
        actionLabel={isFav ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}
        onAction={() => toggleFav(c.id)}
        onClick={() => setPlaying(c)}
      >
        {!c.logoUrl && <span className="tv-tile-initials">{c.name.slice(0, 2).toUpperCase()}</span>}
      </TileCard>
    );
  };

  return (
    <div>
      <TopNav
        siteName={settings.siteName}
        active="tv"
        query={query}
        onQuery={setQuery}
        watchlistCount={watchlist.ids.size}
      />

      {searching ? (
        <div className="container search-results">
          <div className="section-title">
            {t("searchResultsFor")} „{query.trim()}“
          </div>
          {searchLiveMatches.length > 0 || searchIptvMatches.length > 0 ? (
            <div className="grid genre-filtered-grid">
              {searchLiveMatches.map(renderLiveTile)}
              {searchIptvMatches.map((c) => renderIptvTile(c))}
            </div>
          ) : (
            <div className="empty-state">Kein Sender passt zu dieser Suche.</div>
          )}
        </div>
      ) : (
        <div>
          {heroSlides.length > 0 ? (
            <TvHero
              slides={heroSlides}
              hasGuide={mods.liveTv && channels.length > 0}
              favSet={favSet}
              onToggleFav={toggleFav}
              onPlayLive={(slug) => navigate(`/live/${slug}`)}
              onPlayIptv={(c) => setPlaying(c)}
              onOpenChannelInfo={(c) => setPreviewChannel(c)}
              pausedByModal={Boolean(playing || previewChannel)}
            />
          ) : (
            !busy && (
              <div className="banner tv-banner-compact">
                <EmptyBanner
                  icon={Tv}
                  title={t("tvTitle")}
                  text={t("tvEmpty")}
                  ctaLabel="Sender anfragen"
                  ctaIcon={Radio}
                  ctaTo={mods.requests ? "/me?tab=requests&kind=CHANNEL" : undefined}
                />
              </div>
            )
          )}

          <div className="container rows">
            {(byRubrik.length > 1 || favoriteChannels.length > 0 || sources.length > 1) && (
              <div className="genre-switcher-row">
                <div className="genre-switcher-bar" role="tablist" aria-label="TV-Rubriken">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeCategory === null}
                    className={`genre-pill${activeCategory === null ? " active" : ""}`}
                    onClick={() => setActiveCategory(null)}
                  >
                    Alle
                  </button>
                  {favoriteChannels.length > 0 && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeCategory === FAVORITES_CATEGORY}
                      className={`genre-pill${activeCategory === FAVORITES_CATEGORY ? " active" : ""}`}
                      onClick={() =>
                        setActiveCategory((prev) => (prev === FAVORITES_CATEGORY ? null : FAVORITES_CATEGORY))
                      }
                    >
                      Favoriten
                    </button>
                  )}
                  {byRubrik.map(({ rubrik }) => (
                    <button
                      key={rubrik}
                      type="button"
                      role="tab"
                      aria-selected={activeCategory === rubrik}
                      className={`genre-pill${activeCategory === rubrik ? " active" : ""}`}
                      onClick={() => setActiveCategory((prev) => (prev === rubrik ? null : rubrik))}
                    >
                      {rubrik}
                    </button>
                  ))}
                </div>

                {sources.length > 1 && (
                  <select
                    value={sourceId}
                    onChange={(e) => {
                      setSourceId(e.target.value);
                      setActiveCategory(null);
                    }}
                    aria-label="IPTV-Quelle"
                    className="tv-source-select"
                  >
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.channelCount})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {activeCategory && (
              <section className="genre-filtered-section">
                <div className="section-title genre-filtered-head">
                  <span>{activeCategory === FAVORITES_CATEGORY ? "Favoriten" : activeCategory}</span>
                  <span className="genre-filtered-count">{activeCategoryItems.length}</span>
                </div>
                <div className="grid genre-filtered-grid">
                  {activeCategoryItems.map((c) => renderIptvTile(c))}
                </div>
              </section>
            )}

            <div className={activeCategory ? "is-category-hidden" : undefined}>
              {mods.liveTv && channels.length > 0 && (
                <RailRow title={t("tvLiveChannels")}>{channels.map(renderLiveTile)}</RailRow>
              )}

              {favoriteChannels.length > 0 && (
                <RailRow title="Favoriten">{favoriteChannels.map((c) => renderIptvTile(c))}</RailRow>
              )}

              {mods.iptv &&
                byRubrik.map(({ rubrik, items }) => (
                  <RailRow key={rubrik} title={rubrik}>
                    {items.map((c) => renderIptvTile(c, rubrik))}
                  </RailRow>
                ))}

              {mods.iptv && busy && iptvChannels.length === 0 && (
                <div className="mediathek-loading">
                  <Loader2 size={20} className="spin" />
                  <span>Sender werden geladen…</span>
                </div>
              )}

              {!busy && !hasTvContent && heroSlides.length > 0 && (
                <EmptyBanner icon={Tv} title={t("tvTitle")} text={t("tvEmpty")} className="tv-empty" />
              )}
            </div>
          </div>
        </div>
      )}

      {playing && (
        <StreamPlayer
          live
          url={playing.url}
          title={playing.name}
          subtitle={rubrikFor(playing.name, playing.groupName)}
          onClose={() => setPlaying(null)}
        />
      )}

      {previewChannel && (
        <TvChannelModal
          channel={previewChannel}
          now={nowByChannel[previewChannel.slug]}
          onPlay={() => {
            const slug = previewChannel.slug;
            setPreviewChannel(null);
            navigate(`/live/${slug}`);
          }}
          onClose={() => setPreviewChannel(null)}
        />
      )}
    </div>
  );
}

const TvHero = memo(function TvHero({
  slides,
  hasGuide,
  favSet,
  onToggleFav,
  onPlayLive,
  onPlayIptv,
  onOpenChannelInfo,
  pausedByModal,
}: {
  slides: TvHeroSlide[];
  hasGuide: boolean;
  favSet: Set<string>;
  onToggleFav: (id: string) => void;
  onPlayLive: (slug: string) => void;
  onPlayIptv: (c: IptvChannel) => void;
  onOpenChannelInfo: (c: Channel) => void;
  pausedByModal: boolean;
}) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const [controlsHovered, setControlsHovered] = useState(false);
  const [logoFailed, setLogoFailed] = useState<Record<string, boolean>>({});
  const n = slides.length;
  const safeIndex = n > 0 ? index % n : 0;
  const current = slides[safeIndex];
  const paused = pausedByModal || controlsHovered || n < 2;

  useEffect(() => {
    if (index >= n && n > 0) setIndex(0);
  }, [index, n]);

  if (!current) return null;

  const isLive = current.kind === "live";
  const seed = current.channel.name;
  const accentColor = isLive ? current.channel.color : undefined;
  const iptvFav = !isLive && favSet.has(current.channel.id);

  const liveProgressPct =
    isLive && current.now?.current?.item.durationSec && current.now.current.item.durationSec > 0
      ? Math.min(100, (current.now.current.positionSec / current.now.current.item.durationSec) * 100)
      : 0;

  return (
    <div
      className="banner stream-hero-banner"
      style={{
        background: accentColor
          ? `radial-gradient(95% 85% at 72% 24%, ${accentColor}44, transparent 62%), radial-gradient(80% 70% at 15% 85%, ${accentColor}26, transparent 60%), var(--bg)`
          : tintGradient(seed),
      }}
    >
      {/* Ambient channel art / emblem right-of-center so left typography stays razor-sharp */}
      <div className="stream-hero-visual" aria-hidden="true">
        {!isLive && current.channel.logoUrl && !logoFailed[current.channel.id] ? (
          <img
            className="stream-hero-channel-logo"
            src={current.channel.logoUrl}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setLogoFailed((m) => ({ ...m, [current.channel.id]: true }))}
          />
        ) : (
          <div className="stream-hero-emblem" style={accentColor ? { color: accentColor } : undefined}>
            <Radio size={76} strokeWidth={1.5} />
          </div>
        )}
      </div>

      <div
        className="hero-text is-in"
        onMouseEnter={() => setControlsHovered(true)}
        onMouseLeave={() => setControlsHovered(false)}
      >
        <div className="hero-logo-wrap">
          <h1>{current.channel.name}</h1>
        </div>

        <div className="meta-row nf-hero-meta">
          <span className="stream-hero-live-text">
            <span className="live-pulse-ring" />
            <span>LIVE</span>
          </span>
          {isLive ? (
            <>
              {current.now?.current && <span>{current.now.current.item.title}</span>}
              {current.now?.next && (
                <span>
                  Danach {formatClock(current.now.next.startsAt)} · {current.now.next.item.title}
                </span>
              )}
            </>
          ) : (
            <>
              <span>{current.rubrik}</span>
              {current.channel.groupName && current.channel.groupName !== current.rubrik && (
                <span>{current.channel.groupName}</span>
              )}
            </>
          )}
        </div>

        {isLive && liveProgressPct > 0 && (
          <div className="stream-hero-progress">
            <div className="stream-hero-progress-track">
              <div className="stream-hero-progress-fill" style={{ width: `${liveProgressPct}%` }} />
            </div>
          </div>
        )}

        <div className="banner-actions">
          <button
            type="button"
            className="primary nf-hero-play"
            onClick={() => (isLive ? onPlayLive(current.channel.slug) : onPlayIptv(current.channel))}
          >
            <Play size={18} fill="currentColor" />
            <span>Jetzt ansehen</span>
          </button>

          {isLive ? (
            <button
              type="button"
              className="nf-hero-info"
              onClick={() => onOpenChannelInfo(current.channel)}
            >
              <Info size={17} />
              <span>{t("moreInfo")}</span>
            </button>
          ) : (
            hasGuide && (
              <Link to="/guide" className="nf-hero-play-link">
                <button type="button" className="nf-hero-info">
                  <CalendarDays size={17} />
                  <span>{t("programGuide")}</span>
                </button>
              </Link>
            )
          )}

          {!isLive && (
            <button
              type="button"
              className={`ghost nf-icon-btn${iptvFav ? " is-active" : ""}`}
              onClick={() => onToggleFav(current.channel.id)}
              aria-label={iptvFav ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}
              title={iptvFav ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}
            >
              <Bookmark size={17} fill={iptvFav ? "currentColor" : "none"} />
            </button>
          )}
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
            aria-label="Vorheriger Sender"
          >
            <ChevronLeft size={22} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            className="hero-nav-arrow hero-nav-next"
            onClick={() => setIndex((i) => (i + 1) % n)}
            onMouseEnter={() => setControlsHovered(true)}
            onMouseLeave={() => setControlsHovered(false)}
            aria-label="Nächster Sender"
          >
            <ChevronRight size={22} strokeWidth={2.1} />
          </button>
          <div
            className={paused ? "hero-dots is-paused" : "hero-dots"}
            onMouseEnter={() => setControlsHovered(true)}
            onMouseLeave={() => setControlsHovered(false)}
          >
            {slides.map((s, i) => (
              <button
                key={s.key}
                type="button"
                className={i === safeIndex ? "dot-btn active" : "dot-btn"}
                data-title={s.channel.name}
                onClick={() => setIndex(i)}
                aria-label={s.channel.name}
              >
                {i === safeIndex && (
                  <span
                    key={`${s.key}-${safeIndex}`}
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

function TvChannelModal({
  channel,
  now,
  onPlay,
  onClose,
}: {
  channel: Channel;
  now: ChannelNow | undefined;
  onPlay: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const progressPct =
    now?.current?.item.durationSec && now.current.item.durationSec > 0
      ? Math.min(100, (now.current.positionSec / now.current.item.durationSec) * 100)
      : 0;
  const remainingSec =
    now?.current?.item.durationSec && now.current.item.durationSec > 0
      ? Math.max(0, now.current.item.durationSec - now.current.positionSec)
      : 0;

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

  return (
    <div className="nf-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={channel.name}>
      <div className="nf-modal" onClick={(e) => e.stopPropagation()}>
        <div
          className="nf-hero"
          style={{
            background: `radial-gradient(90% 80% at 75% 20%, ${channel.color}55, transparent 62%), ${coverGradient(channel.name)}`,
          }}
        >
          <div className="nf-hero-scrim" />
          <button type="button" className="nf-close-btn" onClick={onClose} aria-label={t("close")}>
            <X size={20} />
          </button>

          <div className="nf-hero-overlay">
            <h2 className="nf-hero-title">{channel.name}</h2>
            <div className="nf-hero-actions">
              {channel.onAir && (
                <button type="button" className="primary nf-play-btn" onClick={onPlay}>
                  <Play size={18} fill="currentColor" />
                  <span>Jetzt ansehen</span>
                </button>
              )}
              <Link to="/guide" onClick={onClose} style={{ textDecoration: "none" }}>
                <button type="button" className="nf-hero-info">
                  <CalendarDays size={16} />
                  <span>{t("programGuide")}</span>
                </button>
              </Link>
            </div>
          </div>
        </div>

        <div className="nf-body">
          <div className="nf-info-grid single">
            <div className="nf-info-main">
              {channel.onAir && progressPct > 0 && (
                <div className="nf-modal-progress">
                  <div className="nf-modal-progress-track">
                    <span className="nf-modal-progress-fill" style={{ width: `${progressPct}%` }} />
                  </div>
                  {remainingSec > 30 && (
                    <span className="nf-modal-progress-label">Noch {formatCompactDuration(remainingSec)}</span>
                  )}
                </div>
              )}
              <div className="nf-meta-line">
                {channel.onAir ? (
                  <span className="stream-hero-live-text">
                    <span className="live-pulse-ring" />
                    <span>LIVE</span>
                  </span>
                ) : (
                  <span>{t("offAirSeason")}</span>
                )}
                {now?.current && <span>Aktuell: {now.current.item.title}</span>}
                {now?.next && (
                  <span>
                    Danach {formatClock(now.next.startsAt)}: {now.next.item.title}
                  </span>
                )}
              </div>
              {channel.description && <p className="nf-overview">{channel.description}</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
