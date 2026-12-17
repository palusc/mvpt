import { ListVideo } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, getCached, Playlist, Settings as AppSettings } from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import TopNav from "../components/TopNav";
import { useI18n } from "../i18n";

export default function PlaylistsPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const [playlists, setPlaylists] = useState<Playlist[]>(() => getCached("playlists", []));
  const [loaded, setLoaded] = useState(() => getCached<Playlist[]>("playlists", []).length > 0);

  useEffect(() => {
    api
      .playlists()
      .then(setPlaylists)
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  return (
    <div>
      <TopNav siteName={settings.siteName} active="playlists" />
      {loaded && playlists.length === 0 ? (
        <EmptyBanner
          icon={ListVideo}
          title={t("playlistsTitle")}
          text="Noch keine Playlists verfügbar. Wende dich an den Admin oder reiche einen Wunsch ein."
          ctaLabel="Anfrage senden"
        />
      ) : (
        <div className="container">
          <div className="page-hero">
            <div className="page-hero-title">
              <h1>
                <ListVideo size={24} style={{ color: "var(--accent)" }} />
                <span>{t("playlistsTitle")}</span>
              </h1>
              <p>{t("playlistsSubtitle")}</p>
            </div>
          </div>

          <div className="grid row rail-scroller">
            {playlists.map((p) => (
              <Link key={p.id} to={`/playlists/${p.id}`} className="poster tv-tile-poster" title={p.name}>
                <span className="poster-bg" style={{ background: `radial-gradient(circle at 20% 20%, ${p.color}55, rgba(16,16,24,0.92))` }} />
                <span className="tv-tile-channel" style={{ color: p.color }}><ListVideo size={30} style={{ opacity: 0.9 }} /><span>{p.name}</span></span>
</Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
