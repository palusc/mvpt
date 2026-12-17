import { Check, Pencil, Plus, Radio, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { api, Channel, ChannelInput } from "../api/client";
import GenreTagPicker from "../components/GenreTagPicker";

const EMPTY: ChannelInput = { name: "", description: "", color: "#7c9bff", kind: "MIXED", genres: "", seasonId: "" };
const SEASON_OPTIONS = [
  { id: "spring", label: "Frühling (März–Mai)" },
  { id: "summer", label: "Sommer (Juni–August)" },
  { id: "autumn", label: "Herbst (September–November)" },
  { id: "winter", label: "Winter & Feiertage (Dezember–Februar)" },
];

const KIND_LABELS: Record<ChannelInput["kind"], string> = {
  MIXED: "Gemischt",
  MOVIES: "Filme",
  SERIES: "Serien",
  GENRE: "Genre",
  SEASONAL: "Saisonal",
};

export default function ChannelsPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<ChannelInput>(EMPTY);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setChannels(await api.channels());
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  function startEdit(channel: Channel) {
    setEditing(channel.id);
    setForm({
      name: channel.name,
      description: channel.description ?? "",
      color: channel.color,
      kind: channel.kind,
      genres: channel.genres ?? "",
      seasonId: channel.seasonId ?? "",
    });
  }

  function startCreate() {
    setEditing("new");
    setForm(EMPTY);
  }

  async function save() {
    setError(null);
    try {
      const payload: ChannelInput = {
        ...form,
        genres: form.kind === "GENRE" || form.kind === "SERIES" || form.kind === "MOVIES" ? form.genres : null,
        seasonId: form.kind === "SEASONAL" || form.kind === "MIXED" ? form.seasonId : null,
      };
      if (editing === "new") await api.createChannel(payload);
      else if (editing) await api.updateChannel(editing, payload);
      setEditing(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Speichern");
    }
  }

  async function remove(id: string) {
    if (!confirm("Sender wirklich löschen?")) return;
    await api.deleteChannel(id);
    await refresh();
  }

  return (
    <div className="page-enter">
      <div className="main-header">
        <h1>Sender (Live TV)</h1>
        <button className="primary" onClick={startCreate}>
          <Plus size={15} />
          <span>Neuer Sender</span>
        </button>
      </div>
      <div className="content">
        <p className="hint" style={{ marginBottom: 20, maxWidth: 760 }}>
          Jeder Sender berechnet live die aktuelle Position im Programm und startet das Video erst beim Öffnen — null
          CPU-Last im Leerlauf.
        </p>

        {editing && (
          <div className="section">
            <h2>{editing === "new" ? "Neuer Sender" : "Sender bearbeiten"}</h2>
            <div className="card form-grid">
              <div className="form-two-col">
                <label>
                  Name
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="Sendername"
                  />
                </label>
                <label>
                  Typ
                  <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ChannelInput["kind"] })}>
                    <option value="MIXED">Gemischt (alles)</option>
                    <option value="MOVIES">Filme</option>
                    <option value="SERIES">Serien</option>
                    <option value="GENRE">Genre / Stichwörter</option>
                    <option value="SEASONAL">Saisonal (Jahreszeit)</option>
                  </select>
                </label>
              </div>
              <div className="form-two-col">
                <label>
                  Beschreibung
                  <input
                    value={form.description ?? ""}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="Kurze Beschreibung des Senders"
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
              {(form.kind === "GENRE" || form.kind === "SERIES" || form.kind === "MOVIES") && (
                <label>
                  {form.kind === "GENRE" ? "Genres & Stichwörter (einfach anklicken)" : "Genres / Stichwörter (optional)"}
                  <GenreTagPicker
                    value={form.genres ?? ""}
                    onChange={(v) => setForm({ ...form, genres: v })}
                    placeholder="Eigenes Stichwort hinzufügen…"
                  />
                </label>
              )}
              {(form.kind === "SEASONAL" || form.kind === "MIXED") && (
                <label>
                  Jahreszeit {form.kind === "MIXED" && "(optionaler Schwerpunkt)"}
                  <select value={form.seasonId ?? ""} onChange={(e) => setForm({ ...form, seasonId: e.target.value })}>
                    <option value="">{form.kind === "MIXED" ? "Keine Bevorzugung" : "Bitte wählen"}</option>
                    {SEASON_OPTIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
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
          <h2>Vorhandene Sender</h2>
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Typ</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {channels.length === 0 && (
                  <tr>
                    <td colSpan={4} style={{ color: "var(--text-dim)" }}>
                      Noch keine Sender angelegt — erstelle oben rechts deinen ersten eigenen Sender oder importiere eine
                      .mvpt-Konfiguration unter Einstellungen.
                    </td>
                  </tr>
                )}
                {channels.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span style={{ color: c.color, fontWeight: 600 }}>{c.name}</span>
                      {c.description && <div style={{ color: "var(--text-dim)", fontSize: 12 }}>{c.description}</div>}
                    </td>
                    <td>{KIND_LABELS[c.kind] ?? c.kind}</td>
                    <td>
                      <span className={`status-label${c.onAir ? " accent" : ""}`}>
                        <Radio size={13} />
                        <span>{c.onAir ? "On Air" : "Off Air"}</span>
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button onClick={() => startEdit(c)}>
                          <Pencil size={13} />
                          <span>Bearbeiten</span>
                        </button>
                        <button className="danger" onClick={() => remove(c.id)}>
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
