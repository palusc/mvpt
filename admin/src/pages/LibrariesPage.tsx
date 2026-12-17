import {
  ArrowUp,
  Captions,
  Check,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Laptop,
  List,
  Pencil,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ChangeEvent, DragEvent, useEffect, useRef, useState } from "react";
import { api, DirectoryBrowseResult, getToken, Library, LibraryType, MediaItem } from "../api/client";
import GenreTagPicker from "../components/GenreTagPicker";
import MediaUploader from "../components/MediaUploader";
import { formatBytes, formatDuration } from "../format";
import { useI18n } from "../i18n";

const VIDEO_EXT_RE = /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|ts|m2ts|mpg|mpeg|ogv)$/i;

function isVideoFile(file: File): boolean {
  return file.type.startsWith("video/") || VIDEO_EXT_RE.test(file.name);
}

function slugFolder(name: string): string {
  const cleaned = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || `library-${Date.now()}`;
}

function itemThumb(item: MediaItem): string {
  if (item.posterUrl) return item.posterUrl;
  const token = getToken();
  return `/api/media/${item.id}/poster${token ? `?token=${encodeURIComponent(token)}` : ""}`;
}

export default function LibrariesPage() {
  const { t } = useI18n();
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [items, setItems] = useState<MediaItem[]>([]);
  const [editingItem, setEditingItem] = useState<string | null>(null);

  const [sourceMode, setSourceMode] = useState<"upload" | "server">("upload");
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [type, setType] = useState<LibraryType>("MOVIES");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<{
    libraryId?: string;
    fileIndex: number;
    fileTotal: number;
    fileName: string;
    pct: number;
  } | null>(null);

  const [browsing, setBrowsing] = useState(false);
  const [browseData, setBrowseData] = useState<DirectoryBrowseResult | null>(null);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [mediaRoot, setMediaRoot] = useState<string>("/media");

  const filePickerRef = useRef<HTMLInputElement>(null);
  const folderPickerRef = useRef<HTMLInputElement>(null);
  const rowUploadRef = useRef<HTMLInputElement>(null);
  const [rowUploadLibId, setRowUploadLibId] = useState<string | null>(null);

  async function refresh() {
    setLibraries(await api.libraries());
  }

  useEffect(() => {
    refresh().catch(() => {});
    api
      .browseDirectories()
      .then((res) => {
        if (res.mediaRoot) setMediaRoot(res.mediaRoot);
        else if (res.current) setMediaRoot(res.current);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const el = folderPickerRef.current;
    if (!el) return;
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
  }, [sourceMode]);

  function addPickedFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const picked = Array.from(fileList).filter(isVideoFile);
    if (picked.length === 0) {
      setError("Keine unterstützten Videodateien ausgewählt (MP4, MKV, MOV, WebM, AVI).");
      return;
    }
    setError(null);
    if (!name.trim()) {
      const rel = (picked[0] as File & { webkitRelativePath?: string }).webkitRelativePath;
      if (rel && rel.includes("/")) {
        setName(rel.split("/")[0]);
      } else {
        setName(type === "MOVIES" ? "Filme" : "Serien");
      }
    }
    setSelectedFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const next = [...prev];
      for (const f of picked) {
        const key = `${f.name}:${f.size}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push(f);
        }
      }
      return next;
    });
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    addPickedFiles(e.dataTransfer.files);
  }

  async function openBrowser(targetPath?: string) {
    setBrowsing(true);
    setBrowseError(null);
    try {
      const data = await api.browseDirectories(targetPath);
      setBrowseData(data);
    } catch (err) {
      setBrowseError(err instanceof Error ? err.message : "Ordner konnte nicht gelesen werden");
    }
  }

  async function uploadBatchToLibrary(libraryId: string, files: File[]) {
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setUploadState({
        libraryId,
        fileIndex: i + 1,
        fileTotal: files.length,
        fileName: file.name,
        pct: 0,
      });
      await api.uploadLibraryFile(libraryId, file, (pct) => {
        setUploadState({
          libraryId,
          fileIndex: i + 1,
          fileTotal: files.length,
          fileName: file.name,
          pct,
        });
      });
    }
    setUploadState(null);
  }

  async function createLibrary() {
    setError(null);
    setStatus(null);
    setBusy("create");
    try {
      const trimmedName = name.trim();
      const targetPath =
        sourceMode === "upload"
          ? `${mediaRoot.replace(/\/+$/, "")}/${slugFolder(trimmedName)}`
          : path.trim();

      const lib =
        sourceMode === "upload"
          ? (await api.libraries()).find((l) => l.path === targetPath) ??
            (await api.createLibrary({ name: trimmedName, path: targetPath, type }))
          : await api.createLibrary({ name: trimmedName, path: targetPath, type });

      if (sourceMode === "upload" && selectedFiles.length > 0) {
        await uploadBatchToLibrary(lib.id, selectedFiles);
      }

      const scan = await api.scanLibrary(lib.id);
      setName("");
      setPath("");
      setSelectedFiles([]);
      setBrowsing(false);
      setStatus(
        `Bibliothek „${lib.name}“ angelegt — ${scan.added} neue Titel gefunden (${scan.total} Videos im Ordner).`,
      );
      await refresh();
    } catch (err) {
      setUploadState(null);
      setError(err instanceof Error ? err.message : "Fehler beim Anlegen");
    } finally {
      setBusy(null);
    }
  }

  async function handleRowUpload(e: ChangeEvent<HTMLInputElement>) {
    const libId = rowUploadLibId;
    const files = e.target.files ? Array.from(e.target.files).filter(isVideoFile) : [];
    e.target.value = "";
    if (!libId || files.length === 0) return;

    setError(null);
    setStatus(null);
    setBusy(libId);
    try {
      await uploadBatchToLibrary(libId, files);
      const scan = await api.scanLibrary(libId);
      setStatus(`${files.length} Video(s) hochgeladen — ${scan.added} neue Titel gefunden.`);
      await refresh();
      if (expanded === libId) await loadItems(libId);
    } catch (err) {
      setUploadState(null);
      setError(err instanceof Error ? err.message : "Upload fehlgeschlagen");
    } finally {
      setBusy(null);
      setRowUploadLibId(null);
    }
  }

  async function rescan(id: string) {
    setError(null);
    setStatus(null);
    setBusy(id);
    try {
      const scan = await api.scanLibrary(id);
      setStatus(`Scan abgeschlossen — ${scan.added} neue Titel gefunden (${scan.total} Videos im Ordner).`);
      await refresh();
      if (expanded === id) await loadItems(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan fehlgeschlagen");
    } finally {
      setBusy(null);
    }
  }

  async function autoLoadLibrary(id: string) {
    setError(null);
    setStatus(null);
    setBusy(`meta-${id}`);
    try {
      const res = await api.fetchLibraryMetadata(id);
      setStatus(`Auto-Load abgeschlossen — ${res.updated} von ${res.total} Titeln mit Online-Metadaten & Covern aktualisiert.`);
      if (expanded === id) await loadItems(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Auto-Load fehlgeschlagen");
    } finally {
      setBusy(null);
    }
  }

  async function autoLoadItem(itemId: string) {
    setError(null);
    setBusy(`item-${itemId}`);
    try {
      const res = await api.fetchMediaMetadata(itemId);
      setStatus(
        res.matched
          ? `Metadaten & Cover für „${res.item.title}“ geladen.`
          : `Kein Online-Treffer — lokales Video-Vorschaubild wird verwendet.`,
      );
      if (expanded) await loadItems(expanded);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Auto-Load fehlgeschlagen");
    } finally {
      setBusy(null);
    }
  }

  async function removeLibrary(id: string) {
    if (!confirm("Bibliothek und alle zugehörigen Einträge wirklich löschen?")) return;
    setBusy(id);
    try {
      await api.deleteLibrary(id);
      if (expanded === id) setExpanded(null);
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function loadItems(id: string) {
    setExpanded(id);
    setItems(await api.mediaItems(id));
  }

  async function removeItem(id: string) {
    if (!confirm("Titel wirklich aus der Bibliothek entfernen?")) return;
    await api.deleteMediaItem(id);
    if (expanded) {
      setItems(await api.mediaItems(expanded));
      await refresh();
    }
  }

  async function saveItem(
    id: string,
    data: { title: string; genre: string; overview: string; trailerUrl: string; posterUrl: string; year: string },
  ) {
    const parsedYear = data.year.trim() ? parseInt(data.year.trim(), 10) : null;
    await api.updateMediaItem(id, {
      title: data.title.trim() || undefined,
      genre: data.genre.trim() || null,
      overview: data.overview.trim() || null,
      trailerUrl: data.trailerUrl.trim() || null,
      posterUrl: data.posterUrl.trim() || null,
      year: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
    });
    if (expanded) setItems(await api.mediaItems(expanded));
    setEditingItem(null);
  }

  const canCreate = sourceMode === "upload" ? Boolean(name.trim()) : Boolean(name.trim() && path.trim());

  return (
    <div className="page-enter">
      <div className="main-header">
        <h1>{t("librariesTitle")}</h1>
      </div>

      <input
        ref={rowUploadRef}
        type="file"
        multiple
        accept="video/*,.mkv,.avi,.mov,.m4v,.webm,.ts"
        onChange={handleRowUpload}
        style={{ display: "none" }}
      />

      <div className="content">
        <MediaUploader libraries={libraries} onDone={() => void refresh()} />
        <details className="section lib-advanced">
          <summary>
            <h2 style={{ display: "inline" }}>Weiteren Ordner einbinden (erweitert)</h2>
          </summary>
          <div className="section-header">
            <h2>{t("newLibrary")}</h2>
            <div className="tabs" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`tab-btn${sourceMode === "upload" ? " active" : ""}`}
                onClick={() => setSourceMode("upload")}
              >
                <Laptop size={15} />
                <span>{t("uploadFromComputer")}</span>
              </button>
              <button
                type="button"
                className={`tab-btn${sourceMode === "server" ? " active" : ""}`}
                onClick={() => setSourceMode("server")}
              >
                <HardDrive size={15} />
                <span>{t("chooseServerFolder")}</span>
              </button>
            </div>
          </div>

          <div className="card form-grid">
            <div className="form-two-col">
              <label>
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Bibliotheksname" />
              </label>
              <label>
                Typ
                <select value={type} onChange={(e) => setType(e.target.value as LibraryType)}>
                  <option value="MOVIES">Filme</option>
                  <option value="SHOWS">Serien</option>
                  <option value="PHOTOS">Fotos</option>
                </select>
              </label>
            </div>

            {sourceMode === "upload" ? (
              <div
                className={`upload-dropzone${dragging ? " dragging" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
              >
                <p className="hint" style={{ margin: 0 }}>
                  {t("uploadDropHint")}
                </p>
                <div className="upload-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => filePickerRef.current?.click()}
                    disabled={busy === "create"}
                  >
                    <Film size={15} />
                    <span>{t("uploadFilesBtn")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => folderPickerRef.current?.click()}
                    disabled={busy === "create"}
                  >
                    <FolderOpen size={15} />
                    <span>{t("uploadFolderBtn")}</span>
                  </button>
                  {selectedFiles.length > 0 && (
                    <button type="button" className="ghost" onClick={() => setSelectedFiles([])}>
                      <X size={14} />
                      <span>Auswahl leeren</span>
                    </button>
                  )}
                </div>

                <input
                  ref={filePickerRef}
                  type="file"
                  multiple
                  accept="video/*,.mkv,.avi,.mov,.m4v,.webm,.ts"
                  onChange={(e) => {
                    addPickedFiles(e.target.files);
                    e.target.value = "";
                  }}
                  style={{ display: "none" }}
                />
                <input
                  ref={folderPickerRef}
                  type="file"
                  multiple
                  onChange={(e) => {
                    addPickedFiles(e.target.files);
                    e.target.value = "";
                  }}
                  style={{ display: "none" }}
                />

                {selectedFiles.length > 0 && (
                  <div className="file-chip-list">
                    {selectedFiles.map((f, idx) => (
                      <span key={`${f.name}-${idx}`} className="file-chip">
                        <Film size={12} style={{ color: "var(--accent)" }} />
                        <span>
                          {f.name} ({formatBytes(String(f.size))})
                        </span>
                      </span>
                    ))}
                  </div>
                )}

                <span style={{ fontSize: 12, color: "var(--text-faint)" }}>
                  Zielordner auf dem Server:{" "}
                  <code>
                    {mediaRoot.replace(/\/+$/, "")}/{name.trim() ? slugFolder(name.trim()) : "mein-ordner"}
                  </code>
                </span>
              </div>
            ) : (
              <>
                <label>
                  Pfad auf dem Server
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      style={{ flex: 1 }}
                      value={path}
                      onChange={(e) => setPath(e.target.value)}
                      placeholder="/media/movies"
                    />
                    <button
                      type="button"
                      onClick={() => (browsing ? setBrowsing(false) : openBrowser(path || undefined))}
                    >
                      {browsing ? <X size={14} /> : <FolderOpen size={14} />}
                      <span>{browsing ? t("close") : "Ordner wählen"}</span>
                    </button>
                  </div>
                </label>
                {browsing && (
                  <div className="folder-browser">
                    <div className="hint" style={{ marginBottom: 6 }}>
                      Es sind nur Ordner sichtbar, die in den Container eingebunden sind (Docker/NAS: Zeile <code>/volume1/…:/media/nas</code> in <code>docker-compose.yml</code>).
                    </div>
                    {browseError && <div className="error">{browseError}</div>}
                    {browseData && (
                      <>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 8,
                            flexWrap: "wrap",
                          }}
                        >
                          <span style={{ fontSize: 13, color: "var(--text-dim)" }}>
                            <strong style={{ color: "var(--text)" }}>{browseData.current}</strong> ({browseData.videoCount} Videodateien)
                          </span>
                          <div style={{ display: "flex", gap: 8 }}>
                            {browseData.parent && (
                              <button type="button" onClick={() => openBrowser(browseData.parent!)}>
                                <ArrowUp size={14} />
                                <span>Hoch</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="primary"
                              onClick={() => {
                                setPath(browseData.current);
                                if (!name.trim()) {
                                  const parts = browseData.current.split("/").filter(Boolean);
                                  if (parts.length > 0) setName(parts[parts.length - 1]);
                                }
                                setBrowsing(false);
                              }}
                            >
                              <Check size={14} />
                              <span>Diesen Ordner wählen</span>
                            </button>
                          </div>
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                          {browseData.directories.length === 0 ? (
                            <span style={{ fontSize: 12.5, color: "var(--text-dim)" }}>
                              Keine Unterordner. Du kannst oben über „{t("uploadFromComputer")}“ direkt Videos vom Mac/PC hochladen.
                            </span>
                          ) : (
                            browseData.directories.map((dir) => (
                              <button key={dir.path} type="button" onClick={() => openBrowser(dir.path)}>
                                <Folder size={13} />
                                <span>{dir.name}</span>
                              </button>
                            ))
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </>
            )}

            {uploadState && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "var(--text-dim)" }}>
                  <span>
                    {t("uploadingProgress")} ({uploadState.fileIndex}/{uploadState.fileTotal}): {uploadState.fileName}
                  </span>
                  <strong>{uploadState.pct}%</strong>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${uploadState.pct}%` }} />
                </div>
              </div>
            )}

            {error && <div className="error">{error}</div>}
            {status && (
              <div className="success-msg">
                <Check size={14} />
                <span>{status}</span>
              </div>
            )}

            <div>
              <button className="primary" onClick={createLibrary} disabled={!canCreate || busy === "create"}>
                {sourceMode === "upload" && selectedFiles.length > 0 ? <Upload size={15} /> : <FolderPlus size={15} />}
                <span>
                  {busy === "create"
                    ? uploadState
                      ? `${t("uploadingProgress")} ${uploadState.pct}%…`
                      : "Lege an & scanne…"
                    : sourceMode === "upload" && selectedFiles.length > 0
                      ? `Anlegen & ${selectedFiles.length} Video(s) hochladen`
                      : "Anlegen & scannen"}
                </span>
              </button>
            </div>
          </div>
        </details>

        <div className="section">
          <h2>{t("existingLibraries")}</h2>
          <div className="card">
            <table className="lib-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Typ</th>
                  <th>Pfad</th>
                  <th>Titel</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {libraries.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ color: "var(--text-dim)" }}>
                      Noch keine Bibliothek angelegt.
                    </td>
                  </tr>
                )}
                {libraries.map((lib) => (
                  <tr key={lib.id}>
                    <td>
                      <strong>{lib.name}</strong>
                    </td>
                    <td>{lib.type === "MOVIES" ? "Filme" : lib.type === "PHOTOS" ? "Fotos" : "Serien"}</td>
                    <td style={{ color: "var(--text-dim)" }}>{lib.path}</td>
                    <td>{lib._count.items}</td>
                    <td>
                      <div className="row-actions">
                        <button
                          onClick={() => {
                            setRowUploadLibId(lib.id);
                            rowUploadRef.current?.click();
                          }}
                          disabled={busy === lib.id}
                          title={t("uploadFilesBtn")}
                        >
                          <Upload size={13} />
                          <span>Upload</span>
                        </button>
                        <button onClick={() => loadItems(lib.id)}>
                          <List size={13} />
                          <span>Inhalt</span>
                        </button>
                        <button
                          onClick={() => autoLoadLibrary(lib.id)}
                          disabled={busy === `meta-${lib.id}`}
                          title="Metadaten & Cover für alle Titel automatisch laden"
                        >
                          <Sparkles size={13} style={{ color: "var(--accent)" }} />
                          <span>{busy === `meta-${lib.id}` ? "Lädt…" : "Auto-Load"}</span>
                        </button>
                        <button onClick={() => rescan(lib.id)} disabled={busy === lib.id}>
                          <RefreshCw size={13} />
                          <span>{busy === lib.id ? "Arbeitet…" : "Scannen"}</span>
                        </button>
                        <button className="danger" onClick={() => removeLibrary(lib.id)} disabled={busy === lib.id}>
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

        {expanded && (
          <div className="section">
            <div className="section-header">
              <h2>Inhalt: {libraries.find((l) => l.id === expanded)?.name}</h2>
              <button
                type="button"
                onClick={() => autoLoadLibrary(expanded)}
                disabled={busy === `meta-${expanded}`}
              >
                <Sparkles size={14} style={{ color: "var(--accent)" }} />
                <span>{busy === `meta-${expanded}` ? "Lädt Metadaten…" : "Alle Metadaten & Cover laden"}</span>
              </button>
            </div>
            <div className="card">
              <table className="items-table">
                <thead>
                  <tr>
                    <th>Titel</th>
                    <th>Genre / Tags</th>
                    <th>Dauer</th>
                    <th>Codec</th>
                    <th>Größe</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ color: "var(--text-dim)" }}>
                        Keine Titel gefunden.
                      </td>
                    </tr>
                  )}
                  {items.map((item) =>
                    editingItem === item.id ? (
                      <ItemEditRow
                        key={item.id}
                        item={item}
                        onSave={saveItem}
                        onAutoLoad={async () => {
                          await autoLoadItem(item.id);
                        }}
                        busyAutoLoad={busy === `item-${item.id}`}
                        onCancel={() => setEditingItem(null)}
                      />
                    ) : (
                      <tr key={item.id} className="item-row" onClick={() => setEditingItem(item.id)} title="Zum Bearbeiten anklicken">
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <img
                              className="item-thumb"
                              src={itemThumb(item)}
                              alt=""
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = "none";
                              }}
                            />
                            <div>
                              <strong>{item.title}</strong>
                              {item.year && (
                                <span style={{ marginLeft: 6, fontSize: 12, color: "var(--text-dim)" }}>
                                  ({item.year})
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>{item.genre ?? <span style={{ color: "var(--text-dim)" }}>—</span>}</td>
                        <td>{formatDuration(item.durationSec)}</td>
                        <td>
                          {item.videoCodec ?? "?"} · {item.width}x{item.height}
                        </td>
                        <td>{formatBytes(item.sizeBytes)}</td>
                        <td>
                          <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => autoLoadItem(item.id)}
                              disabled={busy === `item-${item.id}`}
                              title="Metadaten & Cover automatisch laden"
                            >
                              <Sparkles size={13} style={{ color: "var(--accent)" }} />
                              <span>{busy === `item-${item.id}` ? "…" : "Auto-Load"}</span>
                            </button>
                            <button onClick={() => setEditingItem(item.id)}>
                              <Pencil size={13} />
                              <span>{t("edit")}</span>
                            </button>
                            <button className="danger" onClick={() => removeItem(item.id)}>
                              <Trash2 size={13} />
                              <span>Entfernen</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ItemEditRow({
  item,
  onSave,
  onAutoLoad,
  busyAutoLoad,
  onCancel,
}: {
  item: MediaItem;
  onSave: (
    id: string,
    data: { title: string; genre: string; overview: string; trailerUrl: string; posterUrl: string; year: string },
  ) => void;
  onAutoLoad: () => Promise<void>;
  busyAutoLoad: boolean;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [year, setYear] = useState(item.year ? String(item.year) : "");
  const [genre, setGenre] = useState(item.genre ?? "");
  const [overview, setOverview] = useState(item.overview ?? "");
  const [trailerUrl, setTrailerUrl] = useState(item.trailerUrl ?? "");
  const [posterUrl, setPosterUrl] = useState(item.posterUrl ?? "");
  const [subLang, setSubLang] = useState("de");
  const [subMsg, setSubMsg] = useState<string | null>(null);
  const subFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTitle(item.title);
    setYear(item.year ? String(item.year) : "");
    setGenre(item.genre ?? "");
    setOverview(item.overview ?? "");
    setTrailerUrl(item.trailerUrl ?? "");
    setPosterUrl(item.posterUrl ?? "");
  }, [item]);

  async function handleSubtitleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const ext = file.name.toLowerCase().endsWith(".vtt") ? "vtt" : "srt";
    const content = await file.text();
    const res = await api.uploadSubtitle(item.id, { language: subLang, format: ext, content });
    setSubMsg(`Untertitel gespeichert: ${res.fileName}`);
  }

  return (
    <tr>
      <td colSpan={6}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "10px 0" }}>
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
            <img
              className="item-edit-poster"
              src={posterUrl || itemThumb(item)}
              alt=""
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.opacity = "0.2";
              }}
            />
            <div style={{ flex: 1, minWidth: 260, display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <strong>Titel bearbeiten</strong>
                <button type="button" onClick={onAutoLoad} disabled={busyAutoLoad}>
                  <Sparkles size={14} style={{ color: "var(--accent)" }} />
                  <span>{busyAutoLoad ? "Lädt Metadaten…" : "Metadaten & Cover automatisch laden"}</span>
                </button>
              </div>
              <div className="form-two-col">
                <label>
                  Titel
                  <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Filmtitel" />
                </label>
                <label>
                  Erscheinungsjahr
                  <input
                    value={year}
                    onChange={(e) => setYear(e.target.value.replace(/[^0-9]/g, "").slice(0, 4))}
                    placeholder="2024"
                  />
                </label>
              </div>
              <div className="form-two-col">
                <label>
                  Cover-Bild URL (optional)
                  <input
                    value={posterUrl}
                    onChange={(e) => setPosterUrl(e.target.value)}
                    placeholder="https://…"
                  />
                </label>
                <label>
                  Trailer-URL (optional)
                  <input
                    value={trailerUrl}
                    onChange={(e) => setTrailerUrl(e.target.value)}
                    placeholder="https://youtube.com/watch?v=…"
                  />
                </label>
              </div>
            </div>
          </div>

          <label>
            Genres &amp; Tags (einfach anklicken)
            <GenreTagPicker value={genre} onChange={setGenre} />
          </label>

          <label>
            Beschreibung
            <textarea
              rows={2}
              value={overview}
              onChange={(e) => setOverview(e.target.value)}
              placeholder="Kurzbeschreibung"
            />
          </label>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <select
                value={subLang}
                onChange={(e) => setSubLang(e.target.value)}
                style={{ width: "auto" }}
                aria-label="Untertitel-Sprache"
              >
                <option value="de">Deutsch (DE)</option>
                <option value="en">English (EN)</option>
                <option value="fr">Français (FR)</option>
                <option value="es">Español (ES)</option>
                <option value="it">Italiano (IT)</option>
              </select>
              <button type="button" onClick={() => subFileRef.current?.click()}>
                <Captions size={14} />
                <span>Untertitel hochladen (.srt / .vtt)</span>
              </button>
              <input
                ref={subFileRef}
                type="file"
                accept=".srt,.vtt"
                onChange={handleSubtitleUpload}
                style={{ display: "none" }}
              />
              {subMsg && <span className="success-msg">{subMsg}</span>}
            </div>

            <div className="row-actions">
              <button
                className="primary"
                onClick={() => onSave(item.id, { title, genre, overview, trailerUrl, posterUrl, year })}
              >
                <Check size={13} />
                <span>Speichern</span>
              </button>
              <button onClick={onCancel}>Abbrechen</button>
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}
