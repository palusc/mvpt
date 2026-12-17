import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, Playlist, PlaylistInput } from "../api/client";
import GenreTagPicker from "../components/GenreTagPicker";

const EMPTY: PlaylistInput = { name: "", description: "", color: "#7c9bff", terms: "" };

export default function PlaylistsPage() {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<PlaylistInput>(EMPTY);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setPlaylists(await api.playlists());
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  function startEdit(playlist: Playlist) {
    setEditing(playlist.id);
    setForm({
      name: playlist.name,
      description: playlist.description ?? "",
      color: playlist.color,
      terms: playlist.terms,
    });
  }

  function startCreate() {
    setEditing("new");
    setForm(EMPTY);
  }

  async function save() {
    setError(null);
    try {
      if (editing === "new") await api.createPlaylist(form);
      else if (editing) await api.updatePlaylist(editing, form);
      setEditing(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Speichern");
    }
  }

  async function remove(id: string) {
    if (!confirm("Playlist wirklich löschen?")) return;
    await api.deletePlaylist(id);
    await refresh();
  }

  return (
    <div className="page-enter">
      <div className="main-header">
        <h1>Playlists</h1>
        <button className="primary" onClick={startCreate}>
          <Plus size={15} />
          <span>Neue Playlist</span>
        </button>
      </div>
      <div className="content">
        <p className="hint" style={{ marginBottom: 20, maxWidth: 760 }}>
          Eine Playlist sammelt automatisch alle Titel, deren Genre, Titel oder Beschreibung eines deiner gewählten Tags
          enthält.
        </p>

        {editing && (
          <div className="section">
            <h2>{editing === "new" ? "Neue Playlist" : "Playlist bearbeiten"}</h2>
            <div className="card form-grid">
              <div className="form-two-col">
                <label>
                  Name
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Playlist-Name"
                  />
                </label>
                <label>
                  Farbe
                  <div className="color-field">
                    <input
                      type="color"
                      value={form.color}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                    />
                    <input
                      type="text"
                      value={form.color}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                      maxLength={7}
                    />
                  </div>
                </label>
              </div>
              <label>
                Beschreibung
                <input
                  value={form.description ?? ""}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Kurze Beschreibung der Playlist"
                />
              </label>
              <label>
                Genres &amp; Stichwörter (einfach anklicken)
                <GenreTagPicker
                  value={form.terms}
                  onChange={(v) => setForm({ ...form, terms: v })}
                  placeholder="Eigenes Stichwort hinzufügen…"
                />
              </label>
              {error && <div className="error">{error}</div>}
              <div className="row-actions" style={{ justifyContent: "flex-start" }}>
                <button className="primary" onClick={save}>
                  <Check size={14} />
                  <span>Speichern</span>
                </button>
                <button onClick={() => setEditing(null)}>Abbrechen</button>
              </div>
            </div>
          </div>
        )}

        <div className="section">
          <h2>Vorhandene Playlists</h2>
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Stichwörter</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {playlists.length === 0 && (
                  <tr>
                    <td colSpan={3} style={{ color: "var(--text-dim)" }}>
                      Noch keine Playlists angelegt — erstelle oben rechts deine erste eigene Playlist oder importiere
                      eine .mvpt-Konfiguration unter Einstellungen.
                    </td>
                  </tr>
                )}
                {playlists.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <span style={{ color: p.color, fontWeight: 600 }}>{p.name}</span>
                      {p.description && <div style={{ color: "var(--text-dim)", fontSize: 12 }}>{p.description}</div>}
                    </td>
                    <td>{p.terms}</td>
                    <td>
                      <div className="row-actions">
                        <button onClick={() => startEdit(p)}>
                          <Pencil size={13} />
                          <span>Bearbeiten</span>
                        </button>
                        <button className="danger" onClick={() => remove(p.id)}>
                          <Trash2 size={13} />
                          <span>Löschen</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
