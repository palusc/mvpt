import { ArrowLeft, ListVideo } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, MediaItem, Playlist, Settings as AppSettings } from "../api/client";
import MediaCard from "../components/MediaCard";
import TopNav, { NavSection } from "../components/TopNav";
import { useI18n } from "../i18n";

export default function PlaylistDetailPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const rawScope = searchParams.get("scope");
  const scope: "start" | "movies" | "series" =
    rawScope === "movies" || rawScope === "series" ? rawScope : "start";
  const [playlist, setPlaylist] = useState<(Playlist & { items: MediaItem[] }) | null>(null);

  useEffect(() => {
    if (id) api.playlist(id, scope).then(setPlaylist).catch(() => {});
  }, [id, scope]);

  const backTo =
    scope === "movies"
      ? "/movies?tab=playlists"
      : scope === "series"
        ? "/series?tab=playlists"
        : "/?tab=playlists";
  const activeNav: NavSection = scope;
  const scopeLabel =
    scope === "movies" ? t("navMovies") : scope === "series" ? t("navSeries") : null;

  return (
    <div>
      <TopNav siteName={settings.siteName} active={activeNav} />
      <div className="container" style={{ paddingTop: 20 }}>
        <p style={{ marginTop: 0 }}>
          <Link
            to={backTo}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none", color: "var(--text-dim)", fontSize: 13.5 }}
          >
            <ArrowLeft size={15} />
            <span>{t("backToPlaylists")}</span>
          </Link>
        </p>

        {!playlist ? (
          <p style={{ color: "var(--text-dim)" }}>{t("loading")}</p>
        ) : (
          <>
            <div className="page-hero">
              <div className="page-hero-title">
                <h1>
                  <ListVideo size={24} style={{ color: playlist.color }} />
                  <span style={{ color: playlist.color }}>{playlist.name}</span>
                </h1>
                <p>
                  {playlist.items.length} {t("titlesCount")}
                  {scopeLabel ? ` · ${scopeLabel}` : ""}
                  {playlist.description ? ` · ${playlist.description}` : ""}
                </p>
              </div>
            </div>

            {playlist.items.length === 0 ? (
              <div className="empty-state">{t("noMatchingTitles")}</div>
            ) : (
              <div className="grid">
                {playlist.items.map((item) => (
                  <MediaCard key={item.id} item={item} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
