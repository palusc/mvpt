import { Loader2, Radio, Search, Tv } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, getCached, IptvChannel, IptvSource, Settings as AppSettings } from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import RailRow from "../components/RailRow";
import StreamPlayer from "../components/StreamPlayer";
import TileCard from "../components/TileCard";
import TopNav from "../components/TopNav";
import { useI18n } from "../i18n";

/**
 * Legacy /iptv route — same look as TV: banner + Rubrik rows of tiles,
 * click plays in the shared StreamPlayer. (/tv is the main entry.)
 */
export default function IptvPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const [sources, setSources] = useState<IptvSource[]>(() => getCached("iptvSources", []));
  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [sourceId, setSourceId] = useState<string>("");
  const [group, setGroup] = useState<string>("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(true);
  const [playing, setPlaying] = useState<IptvChannel | null>(null);

  useEffect(() => {
    api
      .iptvSources()
      .then((list) => {
        setSources(list);
        if (list.length > 0) setSourceId(list[0].id);
      })
      .catch(() => {})
      .finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    if (!sourceId) {
      setChannels([]);
      return;
    }
    setBusy(true);
    api
      .iptvChannels({ sourceId })
      .then(setChannels)
      .catch(() => setChannels([]))
      .finally(() => setBusy(false));
  }, [sourceId]);

  useEffect(() => {
    setGroup("");
  }, [sourceId]);

  const groups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of channels) {
      const key = c.groupName?.trim() || "Sonstige";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
  }, [channels]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return channels.filter(
      (c) =>
        (!group || (c.groupName?.trim() || "Sonstige") === group) &&
        (!q || c.name.toLowerCase().includes(q)),
    );
  }, [channels, group, query]);

  const searching = Boolean(group || query.trim());
  const byGroup = useMemo(() => {
    const map = new Map<string, IptvChannel[]>();
    for (const c of channels) {
      const key = c.groupName?.trim() || "Sonstige";
      const list = map.get(key);
      if (list) list.push(c);
      else map.set(key, [c]);
    }
    return groups.map((g) => ({ name: g.name, items: map.get(g.name) ?? [] })).filter((g) => g.items.length > 0);
  }, [channels, groups]);

  const renderTile = (c: IptvChannel) => (
    <TileCard
      key={c.id}
      imageSrc={c.logoUrl}
      seed={c.name}
      logoSrc={c.logoUrl}
      badge={
        <span className="live-tag tv-live-badge">
          <span className="live-pulse-ring" />
          <span>LIVE</span>
        </span>
      }
      hoverTitle={c.name}
      hoverLines={[c.groupName ?? ""].filter(Boolean)}
      onClick={() => setPlaying(c)}
    >
      {!c.logoUrl && <span className="tv-tile-initials">{c.name.slice(0, 2).toUpperCase()}</span>}
    </TileCard>
  );

  if (!busy && sources.length === 0) {
    return (
      <div>
        <TopNav siteName={settings.siteName} active="iptv" />
        <EmptyBanner
          icon={Tv}
          title={t("iptvTitle")}
          text={t("iptvEmpty")}
          ctaLabel="Sender anfragen"
          ctaIcon={Radio}
        />
      </div>
    );
  }

  return (
    <div>
      <TopNav siteName={settings.siteName} active="iptv" />

      <div className="banner tv-banner">
        <div className="hero-content">
          <h1>{t("iptvTitle")}</h1>
          <p>{t("iptvSubtitle")}</p>
          <div className="banner-actions">
            {sources.length > 1 && (
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} aria-label="Quelle">
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.channelCount})
                  </option>
                ))}
              </select>
            )}
            <div className="mediathek-input tv-search-inline">
              <Search size={16} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Sender suchen…" />
            </div>
            {busy && <Loader2 size={18} className="spin" />}
          </div>
        </div>
      </div>

      <div className="container rows tv-rows">
        {groups.length > 1 && (
          <div className="iptv-group-chips">
            <button
              type="button"
              className={group === "" ? "iptv-chip active" : "iptv-chip"}
              onClick={() => setGroup("")}
            >
              Alle ({channels.length})
            </button>
            {groups.map((g) => (
              <button
                key={g.name}
                type="button"
                className={group === g.name ? "iptv-chip active" : "iptv-chip"}
                onClick={() => setGroup(g.name)}
              >
                {g.name} ({g.count})
              </button>
            ))}
          </div>
        )}

        {!searching && byGroup.length > 0 ? (
          byGroup.map((g) => (
            <RailRow key={g.name} title={g.name}>
              {g.items.map(renderTile)}
            </RailRow>
          ))
        ) : (
          <div className="grid row rail-scroller iptv-search-row">{filtered.map(renderTile)}</div>
        )}

        {!busy && filtered.length === 0 && channels.length > 0 && (
          <p className="hint" style={{ marginTop: 18 }}>
            Kein Sender passt zu dieser Suche.
          </p>
        )}
      </div>

      {playing && (
        <StreamPlayer
          live
          url={playing.url}
          title={playing.name}
          footer={
            <p className="hint" style={{ margin: 0, fontSize: 12 }}>
              IPTV-Streams werden direkt vom Anbieter geladen — Verfügbarkeit ändert sich laufend.
            </p>
          }
          onClose={() => setPlaying(null)}
        />
      )}
    </div>
  );
}
