import { CalendarDays, Radio, Tv } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, Channel, ChannelNow, getCached, Settings as AppSettings } from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import RailRow from "../components/RailRow";
import TileCard from "../components/TileCard";
import TopNav from "../components/TopNav";
import { formatClock } from "../format";
import { useI18n } from "../i18n";

/** Legacy /live route — same tiles/rails as the TV hub. */
export default function LiveTvPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [channels, setChannels] = useState<Channel[]>(() => getCached("channels", []));
  const [loaded, setLoaded] = useState(() => getCached<Channel[]>("channels", []).length > 0);
  const [nowByChannel, setNowByChannel] = useState<Record<string, ChannelNow>>({});

  useEffect(() => {
    api
      .channels()
      .then(async (list) => {
        setChannels(list);
        const entries = await Promise.all(
          list.filter((c) => c.onAir).map(async (c) => [c.slug, await api.channelNow(c.slug)] as const),
        );
        setNowByChannel(Object.fromEntries(entries));
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  if (loaded && channels.length === 0) {
    return (
      <div>
        <TopNav siteName={settings.siteName} active="live" />
        <EmptyBanner
          icon={Tv}
          title={t("liveTvTitle")}
          text="Noch keine Sender verfügbar. Wende dich an den Admin oder reiche einen Wunsch ein."
          ctaLabel="Anfrage senden"
        />
      </div>
    );
  }

  return (
    <div>
      <TopNav siteName={settings.siteName} active="live" />

      <div className="banner tv-banner">
        <div className="hero-content">
          <h1>{t("liveTvTitle")}</h1>
          <p>{t("liveTvSubtitle")}</p>
          {channels.length > 0 && (
            <div className="banner-actions">
              <Link to="/guide" style={{ textDecoration: "none" }}>
                <button className="ghost" type="button">
                  <CalendarDays size={16} />
                  <span>{t("programGuide")}</span>
                </button>
              </Link>
            </div>
          )}
        </div>
      </div>

      <div className="container rows tv-rows">
        {channels.length > 0 && (
          <RailRow title={t("tvLiveChannels")}>
            {channels.map((channel) => {
              const now = nowByChannel[channel.slug];
              const progressPct =
                now?.current?.item.durationSec && now.current.item.durationSec > 0
                  ? Math.min(100, (now.current.positionSec / now.current.item.durationSec) * 100)
                  : 0;
              const hoverLines: string[] = [];
              if (channel.description) hoverLines.push(channel.description);
              if (now?.current) hoverLines.push(`▶ ${now.current.item.title}`);
              if (now?.next) hoverLines.push(`${t("upNext")} ${formatClock(now.next.startsAt)}: ${now.next.item.title}`);
              if (!channel.onAir) hoverLines.push(t("offAirSeason"));
              return (
                <TileCard
                  key={channel.id}
                  seed={channel.name}
                  tileStyle={{
                    background: `radial-gradient(circle at 20% 20%, ${channel.color}55, rgba(16,16,24,0.92))`,
                    opacity: channel.onAir ? 1 : 0.55,
                  }}
                  badge={
                    channel.onAir ? (
                      <span className="live-tag">
                        <span className="live-pulse-ring" />
                        <span>{t("liveBadge")}</span>
                      </span>
                    ) : undefined
                  }
                  hoverTitle={channel.name}
                  hoverLines={hoverLines}
                  onClick={() => channel.onAir && navigate(`/live/${channel.slug}`)}
                >
                  <span className="tv-tile-channel" style={{ color: channel.color }}>
                    <Radio size={26} style={{ opacity: 0.9 }} />
                    <span>{channel.name}</span>
                  </span>
                  {channel.onAir && now?.current?.item.durationSec ? (
                    <span className="poster-progress-wrap">
                      <span className="progress-bar">
                        <span className="fill" style={{ width: `${progressPct}%`, background: channel.color }} />
                      </span>
                    </span>
                  ) : null}
                </TileCard>
              );
            })}
          </RailRow>
        )}
      </div>
    </div>
  );
}
