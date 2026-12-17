import MediaCard from "./MediaCard";
import { useI18n } from "../i18n";
import { useWatchlist } from "../useWatchlist";

/** Gemeinsame Watchlist-Ansicht: gleiche Optik auf /watchlist und in „Mein Bereich“. */
export default function WatchlistView() {
  const { t } = useI18n();
  const watchlist = useWatchlist();
  return (
    <>
      <div className="page-hero page-hero-minimal">
        <h1>{t("myWatchlist")}</h1>
      </div>
      {watchlist.items.length === 0 ? (
        <div className="empty-state">{t("emptyWatchlist")}</div>
      ) : (
        <div className="grid">
          {watchlist.items.map((item) => (
            <MediaCard key={item.id} item={item} onRemove={(it) => watchlist.toggle(it)} removeLabel={t("removeFromWatchlist")} />
          ))}
        </div>
      )}
    </>
  );
}
