import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Info,
  Loader2,
  Play,
  Radio,
  Star,
  Tv,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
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
import { cleanChannelName, formatClock, formatCompactDuration } from "../format";
import { useI18n } from "../i18n";
import { useEnabledModules } from "../useSettings";
import { useWatchlist } from "../useWatchlist";

const TV_FAVS_KEY = "movpot_tv_favorites";
const FAVORITES_CATEGORY = "__favorites__";
const TV_PLAYS_KEY = "movpot_tv_plays";

function loadTvPlays(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(TV_PLAYS_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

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
  const [plays, setPlays] = useState<Record<string, number>>(loadTvPlays);

  const startPlay = useCallback((c: IptvChannel) => {
    setPlaying(c);
    setPlays((prev) => {
      const next = { ...prev, [c.id]: (prev[c.id] ?? 0) + 1 };
      try {
        localStorage.setItem(TV_PLAYS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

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

  const mostWatched = useMemo(
    () =>
      iptvChannels
        .filter((c) => (plays[c.id] ?? 0) > 0)
        .sort((a, b) => (plays[b.id] ?? 0) - (plays[a.id] ?? 0))
        .slice(0, 12),
    [iptvChannels, plays],
  );

  // Zapping order: favourites if the current channel is one of them, otherwise the on-screen rail order.
  const zapList = useMemo(() => {
    if (playing && favSet.has(playing.id) && favoriteChannels.length > 1) return favoriteChannels;
    return byRubrik.flatMap((g) => g.items);
  }, [playing, favSet, favoriteChannels, byRubrik]);
  const zap = useCallback(
    (dir: 1 | -1) => {
      if (!playing || zapList.length < 2) return;
      const i = zapList.findIndex((c) => c.id === playing.id);
      startPlay(zapList[(i + dir + zapList.length) % zapList.length]);
    },
    [playing, zapList, startPlay],
  );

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
        className="tv-compact"
        seed={c.name}
        logoSrc={c.logoUrl}
        coverTitle={cleanChannelName(c.name)}
        tileStyle={{
          background: coverGradient(c.name),
        }}
        badge={
          <span className="nf-live-corner">
            <span className="live-pulse-ring" />
            <span>LIVE</span>
          </span>
        }
        metaPrimary={cleanChannelName(c.name)}
        kindLabel="Live TV"
        genreLabel={rubrik}
        actionIcon="star"
        actionActive={isFav}
        actionLabel={isFav ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}
        onAction={() => toggleFav(c.id)}
        onClick={() => startPlay(c)}
      >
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
          {!busy && channels.length + iptvChannels.length === 0 && (
              <div className="banner tv-banner-compact">
                <EmptyBanner
                  icon={Tv}
                  title={t("tvTitle")}
                  text={t("tvEmpty")}
                  ctaLabel="Sender anfragen"
                  ctaIcon={Radio}
                  ctaTo={mods.requests ? "/me?tab=requests&kind=CHANNEL" : undefined}
                  actions={mods.iptv ? <LoadIptvButton /> : undefined}
                />
              </div>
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

              {mostWatched.length > 0 && (
                <RailRow title="Meistgesehen">{mostWatched.map((c) => renderIptvTile(c))}</RailRow>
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
          onPrev={zapList.length > 1 ? () => zap(-1) : undefined}
          onNext={zapList.length > 1 ? () => zap(1) : undefined}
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

/** Empty TV page: load the default German channel list on demand and show why it failed, if it does. */
function LoadIptvButton() {
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const [error, setError] = useState("");
  async function load() {
    setState("busy");
    try {
      const res = await api.seedIptv();
      if (res.channels > 0) {
        window.location.reload();
        return;
      }
      setError(res.error ?? "Keine Sender gefunden.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler");
    }
    setState("error");
  }
  return (
    <>
      <button className="primary" type="button" onClick={load} disabled={state === "busy"}>
        <Radio size={16} />
        <span>{state === "busy" ? "Lade Senderliste…" : "Deutsche Senderliste laden"}</span>
      </button>
      {state === "error" && <span className="hint" role="alert">{error}</span>}
    </>
  );
}
