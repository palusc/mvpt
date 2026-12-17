import { Download, Share, X } from "lucide-react";
import { useState } from "react";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { useI18n } from "../i18n";

export default function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showHelp, setShowHelp] = useState(false);

  if (isInstalled) return null;

  async function handleClick() {
    if (canInstall) {
      await promptInstall();
    } else {
      setShowHelp(true);
    }
  }

  return (
    <>
      <button
        type="button"
        className={compact ? "nav-icon-btn" : "ghost"}
        onClick={handleClick}
        title={t("installApp")}
        aria-label={t("installApp")}
      >
        <Download size={16} />
        {!compact && <span>{t("installApp")}</span>}
      </button>

      {showHelp && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={t("installApp")} onClick={() => setShowHelp(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{t("installApp")}</h3>
              <button type="button" className="icon-close" onClick={() => setShowHelp(false)}>
                <X size={18} />
              </button>
            </div>
            {isIOS ? (
              <p className="modal-text">
                <Share size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                {t("installHelpIos")}
              </p>
            ) : (
              <p className="modal-text">{t("installHelpDesktop")}</p>
            )}
            <div className="modal-actions">
              <button type="button" className="primary" onClick={() => setShowHelp(false)}>
                OK
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
