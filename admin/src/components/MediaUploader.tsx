import { CheckCircle2, Film, FolderOpen, Loader2, UploadCloud, XCircle } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, Library } from "../api/client";
import { classifyUpload, SortTarget } from "../smartSort";

const VIDEO_EXT_RE = /\.(mp4|m4v|mkv|webm|mov|avi|wmv|flv|ts|m2ts|mpg|mpeg|ogv)$/i;
const isVideo = (f: File) => f.type.startsWith("video/") || VIDEO_EXT_RE.test(f.name);

interface Job {
  file: File;
  target: SortTarget;
  state: "wait" | "up" | "done" | "error";
  pct: number;
  error?: string;
}

/** Module-level store: uploads keep running while the user navigates to other admin pages. */
interface UploadState {
  jobs: Job[];
  running: boolean;
  note: string | null;
}
let state: UploadState = { jobs: [], running: false, note: null };
const listeners = new Set<() => void>();
const doneListeners = new Set<() => void>();
const setState = (p: Partial<UploadState>) => {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

async function runUploads(files: File[], libraries: Library[]) {
  const vids = files.filter(isVideo);
  if (vids.length === 0 || state.running) return;
  const libFor = (kind: "MOVIES" | "SHOWS") => libraries.find((l) => l.type === kind);
  const list: Job[] = vids.map((file) => ({ file, target: classifyUpload(file), state: "wait", pct: 0 }));
  setState({ jobs: list, running: true, note: null });
  const touched = new Set<string>();
  const patch = (i: number, p: Partial<Job>) => {
    list[i] = { ...list[i], ...p };
    setState({ jobs: [...list] });
  };
  for (let i = 0; i < list.length; i++) {
    const lib = libFor(list[i].target.kind);
    if (!lib) {
      patch(i, { state: "error", error: list[i].target.kind === "SHOWS" ? "Keine Serien-Bibliothek" : "Keine Film-Bibliothek" });
      continue;
    }
    patch(i, { state: "up" });
    try {
      await api.uploadLibraryFile(lib.id, list[i].file, (pct) => patch(i, { pct }), list[i].target.subdir || undefined);
      patch(i, { state: "done", pct: 100 });
      touched.add(lib.id);
    } catch (err) {
      patch(i, { state: "error", error: err instanceof Error ? err.message : "Fehler" });
    }
  }
  let added = 0;
  for (const id of touched) {
    try {
      added += (await api.scanLibrary(id)).added;
    } catch {
      // scan errors are shown by the library list
    }
  }
  setState({
    running: false,
    note: `${list.filter((j) => j.state === "done").length} von ${list.length} hochgeladen · ${added} neue Titel erkannt.`,
  });
  doneListeners.forEach((l) => l());
}

/** One drop zone for everything: films and episodes are sorted into "Filme" / "Serien" automatically. */
export default function MediaUploader({ libraries, onDone }: { libraries: Library[]; onDone: () => void }) {
  const { jobs, running, note } = useSyncExternalStore(subscribe, () => state);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const l = () => doneRef.current();
    doneListeners.add(l);
    return () => {
      doneListeners.delete(l);
    };
  }, []);

  const libFor = (kind: "MOVIES" | "SHOWS") => libraries.find((l) => l.type === kind);
  const movies = libFor("MOVIES");
  const shows = libFor("SHOWS");
  const start = (files: File[]) => runUploads(files, libraries);

  return (
    <div className="section">
      <div className="section-header">
        <h2>Medien hochladen</h2>
      </div>
      <div
        className={`upload-dropzone${dragging ? " dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void start(Array.from(e.dataTransfer.files));
        }}
      >
        <UploadCloud size={30} style={{ opacity: 0.7 }} />
        <p style={{ margin: 0, fontWeight: 600 }}>Dateien oder ganze Ordner hier hineinziehen</p>
        <p className="hint" style={{ margin: 0 }}>
          Filme landen in <strong>Filme</strong>, Episoden (z. B. „Show.S01E02.mkv“) automatisch in <strong>Serien › Show › Staffel 01</strong>.
        </p>
        <div className="upload-actions">
          <button type="button" className="primary" disabled={running} onClick={() => fileRef.current?.click()}>
            <Film size={15} />
            <span>Dateien wählen</span>
          </button>
          <button type="button" disabled={running} onClick={() => folderRef.current?.click()}>
            <FolderOpen size={15} />
            <span>Ordner wählen</span>
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="video/*,.mkv,.avi,.mov,.m4v,.webm,.ts"
          style={{ display: "none" }}
          onChange={(e) => {
            void start(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        <input
          ref={folderRef}
          type="file"
          multiple
          // @ts-expect-error non-standard but widely supported folder picker
          webkitdirectory=""
          style={{ display: "none" }}
          onChange={(e) => {
            void start(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>

      <p className="hint" style={{ marginTop: 10 }}>
        Speicherort auf dem Server: Filme → <code>{movies?.path ?? "–"}</code> · Serien → <code>{shows?.path ?? "–"}</code>. Du kannst
        Dateien dort auch direkt (z. B. per Netzwerkfreigabe) ablegen; „Neu einlesen“ erkennt sie.
      </p>

      {running && <p className="hint" style={{ marginTop: 10 }}>Der Upload läuft im Hintergrund weiter – du kannst die Seite wechseln.</p>}
      {jobs.length > 0 && (
        <div className="upload-jobs">
          {jobs.map((j, i) => (
            <div key={i} className={`upload-job ${j.state}`}>
              <span className="upload-job-icon">
                {j.state === "done" ? <CheckCircle2 size={16} /> : j.state === "error" ? <XCircle size={16} /> : j.state === "up" ? <Loader2 size={16} className="spin" /> : null}
              </span>
              <span className="upload-job-name">
                <strong>{j.target.label}</strong>
                <small>
                  {j.target.kind === "SHOWS" ? "Serien" : "Filme"}
                  {j.target.subdir ? ` › ${j.target.subdir.replace("/", " › ")}` : ""}
                  {j.error ? ` — ${j.error}` : ""}
                </small>
              </span>
              <span className="upload-job-pct">{j.state === "wait" ? "wartet" : `${j.pct}%`}</span>
              <span className="upload-job-bar">
                <span style={{ width: `${j.pct}%` }} />
              </span>
            </div>
          ))}
        </div>
      )}
      {note && <p className="status-ok" style={{ marginTop: 10 }}>{note}</p>}
    </div>
  );
}
