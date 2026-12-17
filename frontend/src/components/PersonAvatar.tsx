import { useEffect, useState } from "react";
import { api } from "../api/client";
import { coverGradient } from "./MediaCard";

const photoCache = new Map<string, string | null>();

/** Round portrait: TMDB photo if known, otherwise the Wikipedia portrait, otherwise initials. */
export default function PersonAvatar({ name, photoUrl, className = "nf-cast-avatar" }: { name: string; photoUrl?: string | null; className?: string }) {
  const [src, setSrc] = useState<string | null>(photoUrl ?? photoCache.get(name) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (photoUrl || photoCache.has(name)) return;
    let alive = true;
    api
      .personInfo(name)
      .then((p) => {
        photoCache.set(name, p.photoUrl);
        if (alive) setSrc(p.photoUrl);
      })
      .catch(() => photoCache.set(name, null));
    return () => {
      alive = false;
    };
  }, [name, photoUrl]);

  return (
    <div className={className} style={{ background: coverGradient(name) }}>
      {src && !failed ? (
        <img src={src} alt={name} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span className="nf-cast-initials">{name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("")}</span>
      )}
    </div>
  );
}
