import { Settings as AppSettings } from "../api/client";
import TopNav from "../components/TopNav";
import WatchlistView from "../components/WatchlistView";
import { useWatchlist } from "../useWatchlist";

export default function WatchlistPage({ settings }: { settings: AppSettings }) {
  const watchlist = useWatchlist();
  return (
    <div>
      <TopNav siteName={settings.siteName} watchlistCount={watchlist.ids.size} />
      <div className="container">
        <WatchlistView />
      </div>
    </div>
  );
}
