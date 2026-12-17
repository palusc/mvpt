import { WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n";

export default function OfflineIndicator() {
  const { t } = useI18n();
  const [offline, setOffline] = useState(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline = () => setOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online", goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online", goOnline);
    };
  }, []);

  if (!offline) return null;

  return (
    <div className="offline-banner" role="status" aria-live="polite">
      <WifiOff size={15} />
      <span>{t("offlineNotice")}</span>
    </div>
  );
}
