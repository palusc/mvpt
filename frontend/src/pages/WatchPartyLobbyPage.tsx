import { ArrowRight, Film, Loader2, Play, Radio, Search, Users } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, getCached, getToken, MediaItem, RoomSummary, Settings } from "../api/client";
import TopNav from "../components/TopNav";
import { formatDuration } from "../format";

function getThumb(item: MediaItem, token: string | null): string {
  if (item.backdropUrl) return item.backdropUrl;
  if (item.posterUrl) return item.posterUrl;
  return `/api/media/${item.id}/thumbnail?token=${encodeURIComponent(token ?? "")}`;
}

export default function WatchPartyLobbyPage({ settings }: { settings: Settings }) {
  const navigate = useNavigate();
  const token = getToken();

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [roomsLoaded, setRoomsLoaded] = useState(false);
  const [items, setItems] = useState<MediaItem[]>(() => getCached<MediaItem[]>("allItems", []));
  const [codeInput, setCodeInput] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [creatingId, setCreatingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterKind, setFilterKind] = useState<"all" | "movies" | "series">("all");

  const loadRooms = useCallback(() => {
    api
      .rooms()
      .then((list) => {
        setRooms(list);
        setRoomsLoaded(true);
      })
      .catch(() => setRoomsLoaded(true));
  }, []);

  useEffect(() => {
    loadRooms();
    const interval = window.setInterval(loadRooms, 6000);
    return () => window.clearInterval(interval);
  }, [loadRooms]);

  useEffect(() => {
    api
      .mediaItems({ sort: "addedAt", order: "desc" })
      .then(setItems)
      .catch(() => {});
  }, []);

  async function handleJoinCode(e: FormEvent) {
    e.preventDefault();
    const clean = codeInput.trim().toUpperCase();
    if (!clean) return;
    setJoining(true);
    setJoinError(null);
    try {
      await api.getRoom(clean);
      navigate(`/room/${clean}`);
    } catch {
      setJoinError("Raum nicht gefunden. Bitte prüfe den Code.");
    } finally {
      setJoining(false);
    }
  }

  async function handleStartParty(item: MediaItem) {
    setCreatingId(item.id);
    try {
      const room = await api.createRoom(item.id);
      navigate(`/room/${room.code}`);
    } catch {
      setCreatingId(null);
    }
  }

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      const isSeries = Boolean(item.showName);
      if (filterKind === "movies" && isSeries) return false;
      if (filterKind === "series" && !isSeries) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.showName?.toLowerCase().includes(q) ?? false) ||
        (item.genre?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [items, search, filterKind]);

  return (
    <div className="party-lobby-page">
      <TopNav siteName={settings.siteName} />

      <div className="container party-lobby-container">
        {/* Editorial Hero & Join Bar */}
        <section className="party-hero">
          <div className="party-hero-copy">
            <h1>Watch Party</h1>
            <p>
              Gemeinsam streamen in Echtzeit – mit synchroner Wiedergabe, Live-Chat, Reaktionen und flexiblem
              Titelwechsel im Raum.
            </p>
          </div>

          <form className="party-join-form" onSubmit={handleJoinCode}>
            <div className="party-join-input-wrap">
              <input
                type="text"
                className="party-join-input"
                placeholder="Raumcode eingeben (z. B. A1B2C3)"
                value={codeInput}
                maxLength={12}
                onChange={(e) => {
                  setCodeInput(e.target.value.toUpperCase());
                  if (joinError) setJoinError(null);
                }}
                aria-label="Raumcode eingeben"
              />
              <button type="submit" className="primary party-join-btn" disabled={!codeInput.trim() || joining}>
                {joining ? <Loader2 size={16} className="spin" /> : <ArrowRight size={16} />}
                <span>Beitreten</span>
              </button>
            </div>
            {joinError && <div className="party-join-error">{joinError}</div>}
          </form>
        </section>

        {/* Active Watch Parties */}
        <section className="party-section">
          <div className="party-section-head">
            <div>
              <h2>Aktive Watch Parties</h2>
              <p>Tritt einem laufenden Raum mit einem Klick bei.</p>
            </div>
          </div>

          {!roomsLoaded ? (
            <div className="party-empty">Räume werden geladen…</div>
          ) : rooms.length === 0 ? (
            <div className="party-empty">
              Aktuell ist keine Watch Party geöffnet. Wähle unten einen Titel aus, um einen neuen Raum zu starten.
            </div>
          ) : (
            <div className="party-active-grid">
              {rooms.map((room) => (
                <div key={room.id} className="party-room-card">
                  <div className="party-room-thumb">
                    <img
                      src={getThumb(room.mediaItem, token)}
                      alt={room.mediaItem.title}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.opacity = "0";
                      }}
                    />
                    <div className="party-room-scrim" />
                    <span className="party-room-code">{room.code}</span>
                  </div>
                  <div className="party-room-body">
                    <div className="party-room-title">{room.mediaItem.title}</div>
                    <div className="party-room-meta">
                      <span>Host: {room.hostName}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {room.participantCount === 1
                          ? "1 Zuschauer"
                          : `${room.participantCount} Zuschauer`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{room.isPlaying ? "Läuft" : "Pausiert"}</span>
                    </div>
                    <button
                      type="button"
                      className="primary party-room-join-btn"
                      onClick={() => navigate(`/room/${room.code}`)}
                    >
                      <Radio size={15} />
                      <span>Raum beitreten</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Start a New Watch Party */}
        <section className="party-section">
          <div className="party-section-head">
            <div>
              <h2>Neue Watch Party starten</h2>
              <p>Wähle einen Film oder eine Folge – du erhältst sofort einen Raumcode zum Teilen.</p>
            </div>

            <div className="party-picker-controls">
              <div className="party-filter-tabs" role="tablist" aria-label="Medientyp filtern">
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterKind === "all"}
                  className={`party-filter-tab${filterKind === "all" ? " active" : ""}`}
                  onClick={() => setFilterKind("all")}
                >
                  Alle
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterKind === "movies"}
                  className={`party-filter-tab${filterKind === "movies" ? " active" : ""}`}
                  onClick={() => setFilterKind("movies")}
                >
                  Filme
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filterKind === "series"}
                  className={`party-filter-tab${filterKind === "series" ? " active" : ""}`}
                  onClick={() => setFilterKind("series")}
                >
                  Serien
                </button>
              </div>

              <div className="party-search-wrap">
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Titel suchen…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Titel suchen"
                />
              </div>
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="party-empty">Keine passenden Titel in der Bibliothek gefunden.</div>
          ) : (
            <div className="party-catalog-grid">
              {filteredItems.slice(0, 48).map((item) => {
                const dur = item.durationSec ? formatDuration(item.durationSec) : "";
                const isStarting = creatingId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="party-title-card"
                    disabled={creatingId !== null}
                    onClick={() => handleStartParty(item)}
                  >
                    <div className="party-title-thumb">
                      <img
                        src={getThumb(item, token)}
                        alt={item.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.opacity = "0";
                        }}
                      />
                      <div className="party-title-hover">
                        {isStarting ? (
                          <Loader2 size={20} className="spin" />
                        ) : (
                          <>
                            <Users size={16} />
                            <span>Party starten</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="party-title-info">
                      <div className="party-title-name">{item.title}</div>
                      <div className="party-title-meta">
                        {item.year && <span>{item.year}</span>}
                        {item.year && dur && <span aria-hidden="true">·</span>}
                        {dur && <span>{dur}</span>}
                        {!item.year && !dur && (
                          <span>
                            <Film size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                            Bereit zum Starten
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="party-title-play-icon" aria-hidden="true">
                      <Play size={14} fill="currentColor" />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
