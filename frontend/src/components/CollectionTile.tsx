import { useState } from "react";
import { Link } from "react-router-dom";
import type { Collection } from "../api/client";
import { useI18n } from "../i18n";
import { tintGradient } from "./MediaCard";

/**
 * A film series / collection ("Star Wars", "Herr der Ringe", …) shown as ONE tile:
 * franchise backdrop, a fan of its posters and the name. Click opens all titles of the series.
 */
export default function CollectionTile({ collection }: { collection: Collection }) {
  const { t } = useI18n();
  const [bgFailed, setBgFailed] = useState(false);
  const items = collection.items ?? [];
  const lead = items.find((i) => i.backdropUrl) ?? items[0];
  const posters = items.filter((i) => i.posterUrl).slice(0, 3);
  const count = collection._count?.items ?? items.length;

  return (
    <Link className="collection-tile" to={`/collections/${collection.id}`} title={collection.name}>
      <span className="collection-tile-bg" style={{ background: tintGradient(collection.name) }}>
        {lead?.backdropUrl && !bgFailed && (
          <img
            src={lead.backdropUrl}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBgFailed(true)}
          />
        )}
      </span>
      <span className="collection-tile-scrim" aria-hidden="true" />
      {posters.length > 0 && (
        <span className="collection-tile-fan" aria-hidden="true">
          {posters.map((p, i) => (
            <img
              key={p.id}
              src={p.posterUrl ?? ""}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              style={{ ["--fan" as string]: i }}
              onError={(e) => ((e.currentTarget as HTMLImageElement).style.display = "none")}
            />
          ))}
        </span>
      )}
      <span className="collection-tile-body">
        <span className="collection-tile-name">{collection.name}</span>
        <span className="collection-tile-count">
          {count} {t("titlesCount")}
        </span>
      </span>
    </Link>
  );
}
