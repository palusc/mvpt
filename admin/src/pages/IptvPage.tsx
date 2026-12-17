import { ExternalLink, Plus, RefreshCw, Trash2, Tv } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, IptvChannel, IptvSource } from "../api/client";

export default function IptvPage() {
  const [sources, setSources] = useState<IptvSource[]>([]);
  const [channels, setChannels] = useState<IptvChannel[]>([]);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [suggested, setSuggested] = useState<{ name: string; url: string; note: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  async function refresh() {
    const list = await api.iptvSources();
    setSources(list);
    if (list.length > 0) setChannels(await api.iptvChannels({ sourceId: list[0].id }));
    else setChannels([]);
  }

  useEffect(() => {
    refresh().catch(() => {});
    api.iptvSuggested().then(setSuggested).catch(() => {});
  }, []);

  async function addSource() {
    setError(null);
    setStatus(null);
    setBusy("add");
    try {
      const res = await api.iptvAddSource({ name: name.trim(), url: url.trim() });
      setName("");
      setUrl("");
      setStatus(`„${res.name}" importiert — ${res.channelCount} Sender.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import fehlgeschlagen");
    } finally {
      setBusy(null);
    }
  }

  async function reimport(id: string) {
    setBusy(id);
    setError(null);
    try {
      const res = await api.iptvReimport(id);
      setStatus(`${res.channelCount} Sender neu importiert.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erneut importieren fehlgeschlagen");
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    if (!confirm("Playlist und alle zugehörigen Sender entfernen?")) return;
    await api.iptvDeleteSource(id);
    await refresh();
  }

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? channels.filter((c) => c.name.toLowerCase().includes(q)) : channels;
  }, [channels, filter]);

  return (
    <>
      <div className="main-header">
        <h1>IPTV & M3U-Playlists</h1>
      </div>
      <div className="content">
        <div className="section">
          <h2>Playlist hinzufügen</h2>
          <div className="card form-grid">
            <p className="hint" style={{ margin: 0 }}>
              Jede Standard-M3U-Playlist funktioniert (Anbieter-Listen, iptv-org, xTeVe). HLS-Sender (.m3u8) laufen im
              Viewer direkt im Browser.
            </p>
            {suggested && (
              <button
                type="button"
                className="ghost"
                style={{ alignSelf: "flex-start" }}
                onClick={() => {
                  setName(suggested.name);
                  setUrl(suggested.url);
                }}
              >
                <Tv size={14} />
                <span>Vorschlag: {suggested.name}</span>
              </button>
            )}
            <div className="form-two-col">
              <label>
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="z.B. HD-IPTV" maxLength={80} />
              </label>
              <label>
                Playlist-URL (M3U)
                <input
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://…/playlist.m3u"
                  spellCheck={false}
                />
              </label>
            </div>
            {error && <div className="error">{error}</div>}
            {status && <div className="success-msg">{status}</div>}
            <div>
              <button className="primary" disabled={!name.trim() || !url.trim() || busy === "add"} onClick={addSource}>
                <Plus size={15} />
                <span>{busy === "add" ? "Importiere…" : "Importieren"}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="section">
          <h2>Quellen</h2>
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Sender</th>
                  <th>Zuletzt importiert</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {sources.length === 0 && (
                  <tr>
                    <td colSpan={4} style={{ color: "var(--text-dim)" }}>
                      Noch keine Playlist hinterlegt.
                    </td>
                  </tr>
                )}
                {sources.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <a href={s.url} target="_blank" rel="noreferrer" style={{ textDecoration: "none" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          {s.name}
                          <ExternalLink size={12} style={{ color: "var(--text-faint)" }} />
                        </span>
                      </a>
                    </td>
                    <td>{s.channelCount}</td>
                    <td>{s.lastImport ? new Date(s.lastImport).toLocaleString("de-DE") : "—"}</td>
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          disabled={busy === s.id}
                          onClick={() => reimport(s.id)}
                          title="Playlist erneut von der URL laden"
                        >
                          <RefreshCw size={13} />
                          <span>Neu laden</span>
                        </button>
                        <button type="button" className="danger" onClick={() => remove(s.id)}>
                          <Trash2 size={13} />
                          <span>Entfernen</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {channels.length > 0 && (
          <div className="section">
            <div className="section-header">
              <h2>Sender ({visible.length})</h2>
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Sender filtern…"
                style={{ maxWidth: 260 }}
              />
            </div>
            <div className="card">
              <table>
                <thead>
                  <tr>
                    <th style={{ width: "30%" }}>Sender</th>
                    <th style={{ width: "16%" }}>Gruppe</th>
                    <th>Stream</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.slice(0, 250).map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td style={{ color: "var(--text-dim)" }}>{c.groupName ?? "—"}</td>
                      <td
                        style={{
                          color: "var(--text-faint)",
                          fontSize: 12,
                          maxWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={c.url}
                      >
                        {c.url}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {visible.length > 250 && (
                <p className="hint" style={{ marginTop: 10 }}>
                  Erste 250 von {visible.length} Sendern — im Filter eingrenzen.
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
