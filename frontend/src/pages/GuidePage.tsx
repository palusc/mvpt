import { ArrowLeft, CalendarDays, Radio } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Channel, GuideEntry, Settings as AppSettings } from "../api/client";
import TopNav from "../components/TopNav";
import { formatClock } from "../format";
import { useI18n } from "../i18n";

export default function GuidePage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [guides, setGuides] = useState<Record<string, GuideEntry[]>>({});

  useEffect(() => {
    api.channels().then(async (list) => {
      const onAir = list.filter((c) => c.onAir);
      setChannels(onAir);
      const entries = await Promise.all(onAir.map(async (c) => [c.slug, await api.channelGuide(c.slug, 15)] as const));
      setGuides(Object.fromEntries(entries));
    });
  }, []);

  return (
    <div>
      <TopNav siteName={settings.siteName} active="tv" />
      <div className="container" style={{ paddingTop: 20 }}>
        <p style={{ marginTop: 0 }}>
          <Link
            to="/live"
            style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none", color: "var(--text-dim)", fontSize: 13.5 }}
          >
            <ArrowLeft size={15} />
            <span>{t("backToLive")}</span>
          </Link>
        </p>

        <div className="page-hero">
          <div className="page-hero-title">
            <h1>
              <CalendarDays size={24} style={{ color: "var(--accent)" }} />
              <span>{t("programGuide")}</span>
            </h1>
            <p>{t("programGuideSub")}</p>
          </div>
        </div>

        {channels.map((channel) => (
          <div key={channel.id} style={{ marginBottom: 28 }}>
            <div className="section-title" style={{ marginTop: 8 }}>
              <Link
                to={`/live/${channel.slug}`}
                style={{ color: channel.color, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 8 }}
              >
                <Radio size={16} />
                <span>{channel.name}</span>
              </Link>
            </div>
            <div
              style={{
                overflow: "hidden",
                background: "var(--bg-elevated)",
                border: "1px solid var(--border-soft)",
                borderRadius: "var(--radius)",
              }}
            >
              {(guides[channel.slug] ?? []).map((entry, i, arr) => (
                <div
                  key={`${entry.item.id}-${entry.startsAt}`}
                  style={{
                    display: "flex",
                    gap: 14,
                    padding: "11px 18px",
                    borderBottom: i === arr.length - 1 ? "none" : "1px solid var(--border-soft)",
                    fontSize: 13.5,
                    alignItems: "baseline",
                  }}
                >
                  <span style={{ color: channel.color, fontWeight: 700, width: 48, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>
                    {formatClock(entry.startsAt)}
                  </span>
                  <span>{entry.item.title}</span>
                  {entry.item.genre && <span style={{ color: "var(--text-faint)" }}>· {entry.item.genre}</span>}
                </div>
              ))}
              {(guides[channel.slug] ?? []).length === 0 && (
                <div style={{ padding: "14px 18px", color: "var(--text-dim)" }}>{t("noProgramFound")}</div>
              )}
            </div>
          </div>
        ))}

        {channels.length === 0 && <div className="empty-state">{t("noChannelsOnAir")}</div>}
      </div>
    </div>
  );
}
