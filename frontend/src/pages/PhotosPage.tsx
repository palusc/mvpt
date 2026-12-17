import { Image as ImageIcon, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, getCached, getToken, Library, MediaItem, Settings as AppSettings } from "../api/client";
import EmptyBanner from "../components/EmptyBanner";
import TopNav from "../components/TopNav";
import { useI18n } from "../i18n";

const PHOTO_LIBRARY_TYPES = new Set(["PHOTOS"]);

function thumbSrc(item: MediaItem): string {
  const token = getToken();
  return `/api/media/${item.id}/poster${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

function fullSrc(item: MediaItem): string {
  const token = getToken();
  return `/api/media/${item.id}/image${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

export default function PhotosPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const [libraries, setLibraries] = useState<Library[]>(() => getCached("libraries", []));
  const [items, setItems] = useState<MediaItem[]>(() => getCached("allItems", []));
  const [loaded, setLoaded] = useState(() => getCached<MediaItem[]>("allItems", []).length > 0);
  const [selected, setSelected] = useState<MediaItem | null>(null);

  useEffect(() => {
    Promise.all([api.libraries().then(setLibraries), api.mediaItems({ sort: "addedAt", order: "desc" }).then(setItems)])
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const photos = useMemo(() => {
    const ids = new Set(libraries.filter((l) => PHOTO_LIBRARY_TYPES.has(l.type)).map((l) => l.id));
    return items.filter((i) => ids.has(i.libraryId));
  }, [items, libraries]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setSelected(null);
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div>
      <TopNav siteName={settings.siteName} active="photos" />
      <div className="container">
        <div className="page-hero page-hero-minimal">
          <div className="page-hero-title">
            <h1>
              <ImageIcon size={24} style={{ color: "var(--accent)" }} />
              <span>{t("photosTitle")}</span>
            </h1>
            <p>{t("photosSubtitle")}</p>
          </div>
        </div>

        {loaded && photos.length === 0 ? (
          <EmptyBanner icon={ImageIcon} title={t("photosTitle")} text={t("photosEmpty")} />
        ) : (
          <div className="photo-grid">
            {photos.map((item) => (
              <button key={item.id} type="button" className="photo-tile" onClick={() => setSelected(item)}>
                <img src={thumbSrc(item)} alt={item.title} loading="lazy" decoding="async" />
                <span className="photo-tile-name">{item.title}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {selected && (
        <div className="photo-lightbox" role="dialog" aria-modal="true" onClick={() => setSelected(null)}>
          <button
            type="button"
            className="round photo-lightbox-close"
            aria-label="Schließen"
            onClick={() => setSelected(null)}
          >
            <X size={18} />
          </button>
          <img src={fullSrc(selected)} alt={selected.title} onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}
