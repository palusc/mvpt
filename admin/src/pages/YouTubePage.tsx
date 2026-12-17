import { ArrowUpRight, ListVideo, PlaySquare, Plus, Trash2, Video } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { api, YouTubeEntry } from "../api/client";
import { useI18n } from "../i18n";

export default function YouTubePage() {
  const { t } = useI18n();
  const [entries, setEntries] = useState<YouTubeEntry[]>([]);
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<"auto" | "video" | "playlist">("auto");
  const [category, setCategory] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setEntries(await api.youtubeList());
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setError(null);
    setBusy(true);
    try {
      await api.youtubeAdd({
        url: url.trim(),
        mode,
        ...(category.trim() ? { category: category.trim() } : {}),
      });
      setUrl("");
      setCategory("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Einbinden");
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string) {
    if (!confirm("Diesen YouTube-Eintrag entfernen?")) return;
    await api.youtubeDelete(id);
    await refresh();
  }

  return (
    <div className="page-enter">
      <div className="main-header">
        <h1>{t("youtubeTitle")}</h1>
        <a href="/youtube" style={{ textDecoration: "none" }}>
          <button type="button">
            <ArrowUpRight size={15} />
            <span>Im Player öffnen</span>
          </button>
        </a>
      </div>

      <div className="content">
        <p className="hint" style={{ marginBottom: 20, maxWidth: 680 }}>
          {t("youtubeSubtitle")}
        </p>

        <div className="section">
          <form className="card form-grid wide" onSubmit={onAdd}>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <input
                style={{ flex: "3 1 280px" }}
                placeholder={t("youtubeUrlPlaceholder")}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                required
              />
              <select
                style={{ flex: "0 1 150px" }}
                value={mode}
                onChange={(e) => setMode(e.target.value as "auto" | "video" | "playlist")}
              >
                <option value="auto">Auto</option>
                <option value="video">Video</option>
                <option value="playlist">Playlist</option>
              </select>
              <input
                style={{ flex: "1 1 160px" }}
                placeholder="Kategorie (optional)"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                maxLength={60}
              />
              <button className="primary" type="submit" disabled={busy || !url.trim()}>
                <Plus size={15} />
                <span>{busy ? t("loading") : t("youtubeAdd")}</span>
              </button>
            </div>
            {error && <div className="error">{error}</div>}
          </form>
        </div>

        <div className="section">
          <div className="card">
            <table>
              <thead>
                <tr>
                  <th>Titel</th>
                  <th>Typ</th>
                  <th>Kanal</th>
                  <th>Kategorie</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {entries.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ color: "var(--text-dim)" }}>
                      Noch keine YouTube-Videos oder Playlists eingebunden.
                    </td>
                  </tr>
                )}
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {entry.thumbnailUrl ? (
                          <img
                            src={entry.thumbnailUrl}
                            alt=""
                            style={{ width: 56, height: 32, objectFit: "cover", borderRadius: "var(--radius)", flexShrink: 0 }}
                          />
                        ) : (
                          <PlaySquare size={18} style={{ color: "var(--accent)", flexShrink: 0 }} />
                        )}
                        <span>{entry.title}</span>
                      </div>
                    </td>
                    <td>
                      <span className="status-label accent">
                        {entry.kind === "PLAYLIST" ? <ListVideo size={13} /> : <Video size={13} />}
                        <span>{entry.kind === "PLAYLIST" ? "Playlist" : "Video"}</span>
                      </span>
                    </td>
                    <td style={{ color: "var(--text-dim)" }}>{entry.channelName ?? "—"}</td>
                    <td style={{ color: "var(--text-dim)" }}>{entry.category ?? "—"}</td>
                    <td>
                      <div className="row-actions">
                        <button className="danger" onClick={() => onDelete(entry.id)}>
                          <Trash2 size={13} />
                          <span>{t("delete")}</span>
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
