import { Check, KeyRound, Pencil, Trash2, UserPlus, X } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, User } from "../api/client";

export default function UsersPage() {
  const [profiles, setProfiles] = useState<User[]>([]);
  const [username, setUsername] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function refresh() {
    setProfiles(await api.users());
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  async function createProfile(e: FormEvent) {
    e.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) return;
    setError(null);
    setStatus(null);
    setBusy("create");
    try {
      await api.createUser({ username: trimmed });
      setStatus(`Profil „${trimmed}“ angelegt.`);
      setUsername("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Anlegen");
    } finally {
      setBusy(null);
    }
  }

  async function saveRename(profile: User) {
    const trimmed = editName.trim();
    if (!trimmed) return;
    setError(null);
    setStatus(null);
    setBusy(profile.id);
    try {
      await api.updateUser(profile.id, { username: trimmed });
      setStatus(`Profil in „${trimmed}“ umbenannt.`);
      setEditId(null);
      setEditName("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Profil konnte nicht umbenannt werden");
    } finally {
      setBusy(null);
    }
  }

  async function clearLegacyPin(profile: User) {
    setError(null);
    setStatus(null);
    setBusy(profile.id);
    try {
      await api.updateUser(profile.id, { clearPin: true });
      setStatus(`Alte Profil-PIN für „${profile.username}“ entfernt.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "PIN konnte nicht entfernt werden");
    } finally {
      setBusy(null);
    }
  }

  async function removeProfile(profile: User) {
    setError(null);
    setStatus(null);
    setBusy(profile.id);
    try {
      await api.deleteUser(profile.id);
      setStatus(`Profil „${profile.username}“ gelöscht.`);
      setDeleteId(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Profil konnte nicht gelöscht werden");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="main-header">
        <h1>Profile</h1>
      </div>
      <div className="content">
        <div className="section">
          <h2>Neues Profil</h2>
          <form className="card form-grid" onSubmit={createProfile}>
            <p className="hint" style={{ margin: 0 }}>
              Zuschauer wählen nach der einmaligen Family-PIN-Eingabe direkt ihr Profil — ohne eigenes Passwort und
              ohne Selbstregistrierung.
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ flex: "1 1 240px", maxWidth: 360 }}>
                Profilname
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="z.B. Paul, Anna, Wohnzimmer"
                  maxLength={32}
                  autoComplete="off"
                />
              </label>
              <button
                className="primary"
                type="submit"
                disabled={username.trim().length < 1 || busy === "create"}
              >
                <UserPlus size={15} />
                <span>{busy === "create" ? "Lege an…" : "Profil anlegen"}</span>
              </button>
            </div>
            {error && <div className="error">{error}</div>}
            {status && <div className="success-msg">{status}</div>}
          </form>
        </div>

        <div className="section">
          <h2>Profile ({profiles.length})</h2>
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th style={{ width: "34%" }}>Name</th>
                  <th style={{ width: "22%" }}>Erstellt</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {profiles.map((profile) => (
                  <tr key={profile.id}>
                    <td>
                      {editId === profile.id ? (
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            maxLength={32}
                            autoFocus
                            style={{ maxWidth: 220 }}
                          />
                          <button
                            type="button"
                            className="primary"
                            disabled={busy === profile.id || !editName.trim()}
                            onClick={() => saveRename(profile)}
                          >
                            <Check size={14} />
                            <span>Speichern</span>
                          </button>
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => {
                              setEditId(null);
                              setEditName("");
                            }}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <strong>{profile.username}</strong>
                      )}
                    </td>
                    <td style={{ color: "var(--text-dim)" }}>
                      {new Date(profile.createdAt).toLocaleDateString("de-DE")}
                    </td>
                    <td>
                      {deleteId === profile.id ? (
                        <div className="row-actions" style={{ alignItems: "center" }}>
                          <span className="hint" style={{ margin: 0 }}>
                            Fortschritt &amp; Watchlist löschen?
                          </span>
                          <button
                            type="button"
                            className="danger"
                            disabled={busy === profile.id}
                            onClick={() => removeProfile(profile)}
                          >
                            <Trash2 size={13} />
                            <span>Endgültig löschen</span>
                          </button>
                          <button type="button" className="ghost" onClick={() => setDeleteId(null)}>
                            Abbrechen
                          </button>
                        </div>
                      ) : (
                        <div className="row-actions">
                          <button
                            type="button"
                            disabled={busy === profile.id}
                            onClick={() => {
                              setEditId(profile.id);
                              setEditName(profile.username);
                              setDeleteId(null);
                              setError(null);
                              setStatus(null);
                            }}
                          >
                            <Pencil size={13} />
                            <span>Umbenennen</span>
                          </button>
                          {profile.hasPin && (
                            <button
                              type="button"
                              disabled={busy === profile.id}
                              onClick={() => clearLegacyPin(profile)}
                            >
                              <KeyRound size={13} />
                              <span>Profil-PIN entfernen</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="danger"
                            disabled={busy === profile.id}
                            onClick={() => {
                              setDeleteId(profile.id);
                              setEditId(null);
                              setError(null);
                              setStatus(null);
                            }}
                          >
                            <Trash2 size={13} />
                            <span>Löschen</span>
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
                {profiles.length === 0 && (
                  <tr>
                    <td colSpan={3} style={{ color: "var(--text-dim)" }}>
                      Noch keine Profile angelegt. Erstelle oben das erste Profil für dein Heimkino.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
