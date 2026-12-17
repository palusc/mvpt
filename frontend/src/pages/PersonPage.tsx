import { ArrowLeft, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, MediaItem, Settings as AppSettings } from "../api/client";
import MediaCard from "../components/MediaCard";
import PersonAvatar from "../components/PersonAvatar";
import TopNav from "../components/TopNav";

type Info = Awaited<ReturnType<typeof api.personInfo>>;

export default function PersonPage({ settings }: { settings: AppSettings }) {
  const { name = "" } = useParams<{ name: string }>();
  const navigate = useNavigate();
  const [info, setInfo] = useState<Info | null>(null);
  const [titles, setTitles] = useState<MediaItem[] | null>(null);

  useEffect(() => {
    setInfo(null);
    setTitles(null);
    api.personInfo(name).then(setInfo).catch(() => setInfo({ name, photoUrl: null, description: null, bio: null, wikiUrl: null }));
    api.mediaByPerson(name).then(setTitles).catch(() => setTitles([]));
  }, [name]);

  return (
    <div>
      <TopNav siteName={settings.siteName} />
      <div className="container person-page">
        <button type="button" className="ghost person-back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}>
          <ArrowLeft size={16} />
          <span>Zurück</span>
        </button>

        <div className="person-head">
          <PersonAvatar name={name} photoUrl={info?.photoUrl} className="person-avatar" />
          <div className="person-head-text">
            <h1>{name}</h1>
            {info?.description && <p className="person-desc">{info.description}</p>}
            {info?.bio && <p className="person-bio">{info.bio}</p>}
            {info?.wikiUrl && (
              <a className="person-wiki" href={info.wikiUrl} target="_blank" rel="noreferrer">
                <ExternalLink size={14} />
                <span>Mehr auf Wikipedia</span>
              </a>
            )}
          </div>
        </div>

        <h2 className="person-section">In deiner Mediathek</h2>
        {titles === null ? (
          <p style={{ color: "var(--text-dim)" }}>Lädt…</p>
        ) : titles.length === 0 ? (
          <p style={{ color: "var(--text-dim)" }}>
            Keine Titel mit {name} gefunden. <Link to="/">Zur Startseite</Link>
          </p>
        ) : (
          <div className="grid">
            {titles.map((item) => (
              <MediaCard key={item.id} item={item} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
