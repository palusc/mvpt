import { CheckCircle2, Circle, FolderPlus, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, StatsOverview } from "../api/client";
import { formatBytes, formatDuration } from "../format";

export default function DashboardPage() {
  const [stats, setStats] = useState<StatsOverview | null>(null);
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((h: { version?: string }) => setVersion(h.version ?? null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    api.statsOverview().then(setStats).catch(() => {});
  }, []);

  // Quick start only nags about the library now; viewer access is real accounts
  // created under Konten, and every install starts with an admin already.
  const showQuickStart = Boolean(stats && stats.totals.libraries === 0);

  return (
    <>
      <div className="main-header">
        <h1>Dashboard</h1>
      </div>
      <div className="content">
        {!stats ? (
          <p className="hint">Lade…</p>
        ) : (
          <>
            {showQuickStart && (
              <div className="section">
                <h2>Schnellstart</h2>
                <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <p className="hint" style={{ margin: 0 }}>
                    Noch ein Schritt, bis dein Heimkino bereit ist:
                  </p>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      {stats.totals.users > 1 ? (
                        <CheckCircle2 size={16} style={{ color: "var(--success)" }} />
                      ) : (
                        <Circle size={16} style={{ color: "var(--text-faint)" }} />
                      )}
                      <span>
                        Konten für Familie &amp; Freunde{" "}
                        <span style={{ color: "var(--text-dim)" }}>
                          ({stats.totals.users > 1 ? `${stats.totals.users} angelegt` : "nur du"})
                        </span>
                      </span>
                    </span>
                    <Link to="/users" style={{ textDecoration: "none" }}>
                      <button type="button">
                        <UserPlus size={14} />
                        <span>{stats.totals.users > 1 ? "Konten verwalten" : "Konto anlegen"}</span>
                      </button>
                    </Link>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      {stats.totals.libraries > 0 ? (
                        <CheckCircle2 size={16} style={{ color: "var(--success)" }} />
                      ) : (
                        <Circle size={16} style={{ color: "var(--text-faint)" }} />
                      )}
                      <span>
                        Medien-Ordner hinzufügen (Filme oder Serien){" "}
                        <span style={{ color: "var(--text-dim)" }}>
                          ({stats.totals.libraries > 0 ? `${stats.totals.libraries} aktiv` : "noch offen"})
                        </span>
                      </span>
                    </span>
                    <Link to="/libraries" style={{ textDecoration: "none" }}>
                      <button type="button" className={stats.totals.libraries === 0 ? "primary" : undefined}>
                        <FolderPlus size={14} />
                        <span>Ordner hinzufügen</span>
                      </button>
                    </Link>
                  </div>
                </div>
              </div>
            )}

            <div className="stats-row">
              <StatTile label="Titel" value={String(stats.totals.items)} />
              <StatTile label="Bibliotheken" value={String(stats.totals.libraries)} />
              <StatTile label="Konten" value={String(stats.totals.users)} />
              <StatTile label="Gesamtspielzeit" value={formatDuration(stats.totals.durationSec)} />
              <StatTile label="Speicherplatz" value={formatBytes(stats.totals.sizeBytes)} />
            </div>

            <div className="section">
              <h2>Meistgesehen</h2>
              <div className="card">
                <table>
                  <thead>
                    <tr>
                      <th>Titel</th>
                      <th>Wiedergaben</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.mostWatched.length === 0 && (
                      <tr>
                        <td colSpan={2} style={{ color: "var(--text-dim)" }}>
                          Noch keine Wiedergaben.
                        </td>
                      </tr>
                    )}
                    {stats.mostWatched.map((m) => (
                      <tr key={m.mediaItemId}>
                        <td>{m.title}</td>
                        <td>{m.watchCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="section">
              <h2>Nach Genre</h2>
              <div className="card">
                <table>
                  <thead>
                    <tr>
                      <th>Genre</th>
                      <th>Titel</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byGenre.length === 0 && (
                      <tr>
                        <td colSpan={2} style={{ color: "var(--text-dim)" }}>
                          Keine Genre-Daten.
                        </td>
                      </tr>
                    )}
                    {stats.byGenre.map((g) => (
                      <tr key={g.genre}>
                        <td>{g.genre}</td>
                        <td>{g.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="section">
              <h2>Nach Bibliothek</h2>
              <div className="card">
                <table>
                  <thead>
                    <tr>
                      <th>Bibliothek</th>
                      <th>Titel</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byLibrary.length === 0 && (
                      <tr>
                        <td colSpan={2} style={{ color: "var(--text-dim)" }}>
                          Keine Bibliotheken.
                        </td>
                      </tr>
                    )}
                    {stats.byLibrary.map((l) => (
                      <tr key={l.libraryId}>
                        <td>{l.name}</td>
                        <td>{l.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="section">
              <h2>Nach Auflösung</h2>
              <div className="card">
                <table>
                  <thead>
                    <tr>
                      <th>Auflösung</th>
                      <th>Titel</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byResolution.length === 0 && (
                      <tr>
                        <td colSpan={2} style={{ color: "var(--text-dim)" }}>
                          Keine Daten.
                        </td>
                      </tr>
                    )}
                    {stats.byResolution.map((r) => (
                      <tr key={String(r.height)}>
                        <td>{r.label}</td>
                        <td>{r.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="section">
              <h2>Nach Codec</h2>
              <div className="card">
                <table>
                  <thead>
                    <tr>
                      <th>Codec</th>
                      <th>Titel</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.byCodec.length === 0 && (
                      <tr>
                        <td colSpan={2} style={{ color: "var(--text-dim)" }}>
                          Keine Daten.
                        </td>
                      </tr>
                    )}
                    {stats.byCodec.map((c) => (
                      <tr key={c.codec}>
                        <td>{c.codec}</td>
                        <td>{c.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        <div className="section">
          <h2>Version & Update</h2>
          <div className="card" style={{ display: "grid", gap: 8 }}>
            <div>
              Installierte Version: <strong>{version ?? "…"}</strong>
            </div>
            <p className="hint" style={{ margin: 0 }}>
              Update per Docker (im Projektordner auf dem NAS/Server): Datenbank wird vorher gesichert, Migrationen laufen automatisch.
            </p>
            <code style={{ userSelect: "all" }}>bash scripts/update.sh</code>
          </div>
        </div>
      </div>
    </>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat-tile">
      <div className="value">{value}</div>
      <div className="label">{label}</div>
    </div>
  );
}
