import { Settings as AppSettings } from "../api/client";
import MediaCard from "../components/MediaCard";
import TopNav from "../components/TopNav";
import { useI18n } from "../i18n";
import { useWatchlist } from "../useWatchlist";

export default function WatchlistPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const watchlist = useWatchlist();

  return (
    <div>
      <TopNav siteName={settings.siteName} watchlistCount={watchlist.ids.size} />
      <div className="container">
        <div className="page-hero page-hero-minimal">
          <h1>{t("myWatchlist")}</h1>
        </div>

        {watchlist.items.length === 0 ? (
          <div className="empty-state">{t("emptyWatchlist")}</div>
        ) : (
          <div className="grid">
            {watchlist.items.map((item) => (
              <MediaCard
                key={item.id}
                item={item}
                onRemove={(it) => watchlist.toggle(it)}
                removeLabel={t("removeFromWatchlist")}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
