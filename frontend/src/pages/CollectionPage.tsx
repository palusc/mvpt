import { ArrowLeft, Layers } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, Collection, MediaItem, Settings as AppSettings } from "../api/client";
import MediaCard from "../components/MediaCard";
import TopNav from "../components/TopNav";
import { useI18n } from "../i18n";

export default function CollectionPage({ settings }: { settings: AppSettings }) {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const [collection, setCollection] = useState<(Omit<Collection, "items"> & { items: MediaItem[] }) | null>(null);

  useEffect(() => {
    if (id) api.collection(id).then(setCollection).catch(() => {});
  }, [id]);

  return (
    <div>
      <TopNav siteName={settings.siteName} />
      <div className="container" style={{ paddingTop: 20 }}>
        <p style={{ marginTop: 0 }}>
          <Link
            to="/"
            style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none", color: "var(--text-dim)", fontSize: 13.5 }}
          >
            <ArrowLeft size={15} />
            <span>{t("backToLibrary")}</span>
          </Link>
        </p>

        {!collection ? (
          <p style={{ color: "var(--text-dim)" }}>{t("loading")}</p>
        ) : (
          <>
            <div className="page-hero">
              <div className="page-hero-title">
                <h1>
                  <Layers size={24} style={{ color: "var(--accent)" }} />
                  <span>{collection.name}</span>
                </h1>
                <p>
                  {collection.items.length} {t("titlesInCollection")}
                </p>
              </div>
            </div>
            <div className="grid">
              {collection.items.map((item) => (
                <MediaCard key={item.id} item={item} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
