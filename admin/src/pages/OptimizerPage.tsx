import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  Copy,
  Download,
  HardDrive,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AnalyzedMediaItem,
  api,
  LibraryAnalysis,
  MaxResolution,
  OptimizerCapabilities,
  OptimizerPresetId,
  OptimizerState,
} from "../api/client";
import { formatBytes } from "../format";

const DOCKER_COMPOSE_SNIPPET = `services:
  movpot:
    build: .
    container_name: movpot
    restart: unless-stopped
    ports:
      - "\${MOVPOT_PORT:-3000}:3000"
    environment:
      PORT: 3000
      HOST: 0.0.0.0
      DATA_DIR: /data
      DATABASE_URL: file:/data/movpot.db
      MEDIA_ROOT: /media
      TZ: Europe/Berlin
      AUTO_SCAN_MINUTES: 30
      OPTIMIZER_THREADS: 0
      JWT_SECRET: \${JWT_SECRET:-}
    volumes:
      - ./data:/data
      # Schreibbar für Bibliothek-Komprimierung & Uploads
      - \${MEDIA_DIR:-./media}:/media
    # Optional für Hardware-Transcoding (Intel/AMD Linux):
    # devices:
    #   - /dev/dri:/dev/dri
`;

function formatEta(sec: number | null): string {
  if (!sec || sec <= 0) return "—";
  if (sec < 60) return `${sec} Sek.`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m} Min. ${s} Sek.`;
  const h = Math.floor(m / 60);
  return `${h} Std. ${m % 60} Min.`;
}

function resolutionLabel(width: number | null, height: number | null): string {
  if (!height) return "—";
  if (height >= 2000) return "4K";
  if (height >= 1000) return "1080p";
  if (height >= 700) return "720p";
  return `${width ?? "?"}×${height}`;
}

export default function OptimizerPage() {
  const [caps, setCaps] = useState<OptimizerCapabilities | null>(null);
  const [analysis, setAnalysis] = useState<LibraryAnalysis | null>(null);
  const [state, setState] = useState<OptimizerState | null>(null);

  const [preset, setPreset] = useState<OptimizerPresetId>("h264_hq");
  const [maxResolution, setMaxResolution] = useState<MaxResolution>("original");
  const [keepOriginal, setKeepOriginal] = useState(false);
  const [minSavingsPercent, setMinSavingsPercent] = useState(8);
  // VMAF target for the measured-quality mode: 95 = visually indistinguishable,
  // 92/90 trade a little sharpness for noticeably smaller files.
  const [targetVmaf, setTargetVmaf] = useState(95);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const wasRunningRef = useRef(false);

  const loadAnalysis = useCallback(
    async (targetPreset: OptimizerPresetId) => {
      setLoading(true);
      try {
        const res = await api.optimizerAnalyze(targetPreset);
        setAnalysis(res);
        setSelectedIds(new Set(res.items.filter((i) => i.status === "recommended").map((i) => i.id)));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Analyse fehlgeschlagen");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    Promise.all([api.optimizerCapabilities(), api.optimizerStatus()])
      .then(([c, s]) => {
        setCaps(c);
        setState(s);
        wasRunningRef.current = s.running;
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Fehler beim Laden"));
  }, []);

  useEffect(() => {
    void loadAnalysis(preset);
  }, [preset, loadAnalysis]);

  // Poll status while running
  useEffect(() => {
    const interval = window.setInterval(() => {
      api
        .optimizerStatus()
        .then((next) => {
          setState(next);
          if (wasRunningRef.current && !next.running) {
            void loadAnalysis(preset);
          }
          wasRunningRef.current = next.running;
        })
        .catch(() => {});
    }, state?.running ? 1400 : 6000);
    return () => window.clearInterval(interval);
  }, [state?.running, preset, loadAnalysis]);

  const activeOrQueuedIds = useMemo(() => {
    const set = new Set<string>();
    if (state?.activeJob) set.add(state.activeJob.mediaItemId);
    for (const q of state?.queue ?? []) set.add(q.mediaItemId);
    return set;
  }, [state]);

  const recommendedIds = useMemo(
    () => (analysis?.items ?? []).filter((i) => i.status === "recommended").map((i) => i.id),
    [analysis],
  );

  function toggleItem(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllEligible() {
    const eligible = (analysis?.items ?? []).filter((i) => i.status !== "missing" && i.status !== "readonly");
    if (selectedIds.size >= eligible.length && eligible.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(eligible.map((i) => i.id)));
    }
  }

  async function startJobs(ids: string[]) {
    if (ids.length === 0) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.optimizerStart({
        mediaItemIds: ids,
        preset,
        maxResolution,
        keepOriginal,
        minSavingsPercent,
        ...(preset === "vmaf_target" ? { targetVmaf } : {}),
      });
      setState(res.state);
      wasRunningRef.current = res.state.running;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Komprimierung konnte nicht gestartet werden");
    } finally {
      setBusy(false);
    }
  }

  async function cancelAll() {
    setBusy(true);
    try {
      const res = await api.optimizerCancel();
      setState(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Abbruch fehlgeschlagen");
    } finally {
      setBusy(false);
    }
  }

  function copyText(key: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedCmd(key);
    window.setTimeout(() => setCopiedCmd((prev) => (prev === key ? null : prev)), 2000);
  }

  function downloadCompose() {
    const blob = new Blob([DOCKER_COMPOSE_SNIPPET], { type: "text/yaml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "docker-compose.yml";
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderStatusBadge(item: AnalyzedMediaItem) {
    if (activeOrQueuedIds.has(item.id)) {
      return <span style={{ color: "var(--accent)", fontWeight: 600 }}>In Arbeit</span>;
    }
    if (item.status === "recommended") {
      return (
        <span style={{ color: "var(--success)", fontWeight: 600 }}>
          −{item.estimatedSavingsPct}% (~{formatBytes(item.estimatedSavingsBytes)})
        </span>
      );
    }
    if (item.status === "readonly") {
      return <span style={{ color: "var(--danger)" }}>Schreibgeschützt</span>;
    }
    if (item.status === "missing") {
      return <span style={{ color: "var(--text-faint)" }}>Fehlt</span>;
    }
    return <span style={{ color: "var(--text-dim)" }}>Optimal</span>;
  }

  return (
    <>
      <div className="main-header">
        <div>
          <h1 style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <HardDrive size={20} style={{ color: "var(--accent)" }} />
            <span>Speicher & Docker</span>
          </h1>
          <p className="hint" style={{ margin: "4px 0 0" }}>
            Mediathek verlustarm komprimieren, als MP4 (Faststart) formatieren und als Docker-Container betreiben.
          </p>
        </div>
        <button type="button" onClick={() => loadAnalysis(preset)} disabled={loading}>
          <RefreshCw size={15} />
          <span>Neu analysieren</span>
        </button>
      </div>

      <div className="content">
        {error && (
          <div
            className="card"
            style={{
              marginBottom: 20,
              borderColor: "color-mix(in srgb, var(--danger) 40%, transparent)",
              color: "var(--danger)",
              display: "flex",
              alignItems: "center",
              gap: 10,
            }}
          >
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        {caps && !caps.ffmpegAvailable && (
          <div className="card" style={{ marginBottom: 20, borderColor: "color-mix(in srgb, var(--danger) 40%, transparent)" }}>
            <strong style={{ color: "var(--danger)" }}>FFmpeg nicht gefunden.</strong>{" "}
            <span className="hint">
              Im movpot Docker-Container ist FFmpeg bereits vorinstalliert. Auf dem Host bitte `ffmpeg` installieren.
            </span>
          </div>
        )}

        {/* Top KPI Stats */}
        <div className="stats-row">
          <div className="stat-tile">
            <div className="value">{analysis ? formatBytes(analysis.totalSizeBytes) : "—"}</div>
            <div className="label">Bibliothek-Größe</div>
          </div>
          <div className="stat-tile">
            <div className="value" style={{ color: "var(--success)" }}>
              {analysis ? `~${formatBytes(analysis.estimatedSavingsBytes)}` : "—"}
            </div>
            <div className="label">Mögliche Ersparnis</div>
          </div>
          <div className="stat-tile">
            <div className="value">{analysis ? String(analysis.recommendedCount) : "—"}</div>
            <div className="label">Optimierbare Dateien</div>
          </div>
          <div className="stat-tile">
            <div className="value" style={{ color: "var(--accent)" }}>
              {state ? formatBytes(state.totalSavedBytes) : "0 B"}
            </div>
            <div className="label">Bereits gespart</div>
          </div>
        </div>

        {/* Active Job Progress */}
        {state?.running && state.activeJob && (
          <div className="section">
            <h2>Aktive Komprimierung</h2>
            <div className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>{state.activeJob.title}</div>
                  <div className="hint" style={{ marginTop: 2 }}>
                    {state.activeJob.progressPct}% · Tempo {state.activeJob.speed ?? "—"} · Restzeit{" "}
                    {formatEta(state.activeJob.etaSec)}
                    {state.queue.length > 0 ? ` · +${state.queue.length} in Warteschlange` : ""}
                  </div>
                </div>
                <button type="button" className="danger" onClick={cancelAll} disabled={busy}>
                  <Square size={14} />
                  <span>Abbrechen</span>
                </button>
              </div>
              <div
                style={{
                  width: "100%",
                  height: 8,
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.1)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${Math.max(2, state.activeJob.progressPct)}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: "var(--accent)",
                    transition: "width 0.35s ease",
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {/* Preset & Safety Controls */}
        <div className="section">
          <h2>Komprimierungs-Profil</h2>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 12,
              marginBottom: 16,
            }}
          >
            {(caps?.presets ?? []).map((p) => {
              const active = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={!p.available}
                  onClick={() => setPreset(p.id)}
                  style={{
                    textAlign: "left",
                    alignItems: "flex-start",
                    flexDirection: "column",
                    padding: 16,
                    gap: 6,
                    borderRadius: "var(--radius)",
                    background: active ? "var(--surface-hover)" : "var(--bg-elevated)",
                    borderColor: active ? "var(--accent)" : "var(--border)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", width: "100%", gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 14, color: "var(--text)" }}>{p.name}</span>
                    {p.recommended && (
                      <span style={{ fontSize: 11, color: "var(--accent)", fontWeight: 600 }}>Empfohlen</span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--accent-strong)" }}>
                    {p.codecLabel} · {p.typicalSavings}
                  </div>
                  <div style={{ fontSize: 12.5, color: "var(--text-dim)", lineHeight: 1.45, fontWeight: 400 }}>
                    {p.description}
                  </div>
                </button>
              );
            })}
          </div>

          <div
            className="card"
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 16,
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 18 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
                <span style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>Max. Auflösung:</span>
                <select
                  value={maxResolution}
                  onChange={(e) => setMaxResolution(e.target.value as MaxResolution)}
                  style={{ width: "auto" }}
                >
                  <option value="original">Original behalten (kein Verlust)</option>
                  <option value="1080p">Max. 1080p Full-HD</option>
                  <option value="720p">Max. 720p HD</option>
                </select>
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
                <span style={{ color: "var(--text-dim)", whiteSpace: "nowrap" }}>Mindest-Ersparnis:</span>
                <select
                  value={minSavingsPercent}
                  onChange={(e) => setMinSavingsPercent(Number(e.target.value))}
                  style={{ width: "auto" }}
                >
                  <option value={5}>5 %</option>
                  <option value={8}>8 % (Standard)</option>
                  <option value={15}>15 %</option>
                  <option value={25}>25 %</option>
                </select>
              </label>

              {preset === "vmaf_target" && (
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13.5, minWidth: 260 }}>
                  <span style={{ color: "var(--text-dim)", display: "flex", justifyContent: "space-between", gap: 10 }}>
                    <span>Qualitätsziel</span>
                    <strong style={{ color: "var(--accent-strong)" }}>VMAF {targetVmaf}</strong>
                  </span>
                  <input
                    type="range"
                    min={88}
                    max={99}
                    step={1}
                    value={targetVmaf}
                    onChange={(e) => setTargetVmaf(Number(e.target.value))}
                    style={{ width: "100%" }}
                  />
                  <span style={{ fontSize: 11.5, color: "var(--text-faint)", lineHeight: 1.4 }}>
                    {targetVmaf >= 95
                      ? "Visuell nicht vom Original zu unterscheiden"
                      : targetVmaf >= 92
                        ? "Sehr gut — minimal weniger Schärfe, spürbar kleiner"
                        : "Gut für Handy/Tablet — deutlich kleiner"}
                  </span>
                </label>
              )}

              <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={keepOriginal}
                  onChange={(e) => setKeepOriginal(e.target.checked)}
                  style={{ width: "auto" }}
                />
                <span>Original als `.orig.bak` behalten</span>
              </label>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text-dim)" }}>
              <ShieldCheck size={15} style={{ color: "var(--success)" }} />
              <span>Automatischer Integritäts- & Größen-Check vor dem Ersetzen ({caps?.threads ?? 1} Threads)</span>
            </div>
          </div>
        </div>

        {/* Media Files Table */}
        <div className="section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Dateien in der Mediathek</h2>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              {recommendedIds.length > 0 && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy || !caps?.ffmpegAvailable}
                  onClick={() => startJobs(recommendedIds)}
                >
                  <Sparkles size={15} />
                  <span>Alle {recommendedIds.length} empfohlenen optimieren</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy || selectedIds.size === 0 || !caps?.ffmpegAvailable}
                onClick={() => startJobs(Array.from(selectedIds))}
              >
                <Play size={14} />
                <span>Auswahl starten ({selectedIds.size})</span>
              </button>
            </div>
          </div>

          <div className="card" style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 36 }}>
                    <input
                      type="checkbox"
                      aria-label="Alle auswählen"
                      checked={
                        (analysis?.items.filter((i) => i.status !== "missing" && i.status !== "readonly").length ?? 0) >
                          0 &&
                        selectedIds.size ===
                          (analysis?.items.filter((i) => i.status !== "missing" && i.status !== "readonly").length ?? 0)
                      }
                      onChange={toggleAllEligible}
                      style={{ width: "auto" }}
                    />
                  </th>
                  <th>Titel</th>
                  <th>Format</th>
                  <th>Bitrate</th>
                  <th>Größe</th>
                  <th>Potenzial</th>
                  <th style={{ textAlign: "right" }}>Aktion</th>
                </tr>
              </thead>
              <tbody>
                {loading && !analysis && (
                  <tr>
                    <td colSpan={7} style={{ color: "var(--text-dim)" }}>
                      Analysiere Mediathek…
                    </td>
                  </tr>
                )}
                {!loading && analysis && analysis.items.length === 0 && (
                  <tr>
                    <td colSpan={7} style={{ color: "var(--text-dim)" }}>
                      Noch keine Medien in der Bibliothek.
                    </td>
                  </tr>
                )}
                {(analysis?.items ?? []).map((item) => {
                  const disabled = item.status === "missing" || item.status === "readonly";
                  const inWork = activeOrQueuedIds.has(item.id);
                  return (
                    <tr key={item.id}>
                      <td>
                        <input
                          type="checkbox"
                          disabled={disabled || inWork}
                          checked={selectedIds.has(item.id)}
                          onChange={() => toggleItem(item.id)}
                          style={{ width: "auto" }}
                        />
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{item.title}</div>
                        <div style={{ fontSize: 12, color: "var(--text-faint)" }}>
                          {item.libraryName} · {item.reason}
                        </div>
                      </td>
                      <td>
                        <span style={{ textTransform: "uppercase", fontSize: 12.5 }}>
                          {item.videoCodec ?? "?"} · {resolutionLabel(item.width, item.height)}
                        </span>
                      </td>
                      <td>{item.bitrateMbps ? `${item.bitrateMbps.toFixed(1)} Mbit/s` : "—"}</td>
                      <td>{formatBytes(item.sizeBytes)}</td>
                      <td>{renderStatusBadge(item)}</td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          disabled={disabled || inWork || busy || !caps?.ffmpegAvailable}
                          onClick={() => startJobs([item.id])}
                        >
                          <Sparkles size={13} />
                          <span>{inWork ? "Läuft…" : "Komprimieren"}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Optimization History */}
        {state && state.history.length > 0 && (
          <div className="section">
            <h2>Letzte Optimierungen</h2>
            <div className="card" style={{ overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>
                    <th>Titel</th>
                    <th>Status</th>
                    <th>Vorher → Nachher</th>
                    <th>Ergebnis</th>
                  </tr>
                </thead>
                <tbody>
                  {state.history.slice(0, 12).map((job) => (
                    <tr key={job.id}>
                      <td style={{ fontWeight: 500 }}>{job.title}</td>
                      <td>
                        {job.status === "done" && (
                          <span style={{ color: "var(--success)", display: "inline-flex", alignItems: "center", gap: 5 }}>
                            <CheckCircle2 size={14} /> Fertig
                          </span>
                        )}
                        {job.status === "skipped" && <span style={{ color: "var(--text-dim)" }}>Übersprungen</span>}
                        {job.status === "cancelled" && <span style={{ color: "var(--text-faint)" }}>Abgebrochen</span>}
                        {job.status === "failed" && <span style={{ color: "var(--danger)" }}>Fehler</span>}
                      </td>
                      <td>
                        {formatBytes(job.originalBytes)}
                        {job.newBytes ? ` → ${formatBytes(job.newBytes)}` : ""}
                      </td>
                      <td style={{ color: "var(--text-dim)" }}>{job.message ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Docker Container Section */}
        <div className="section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <Box size={18} style={{ color: "var(--accent)" }} />
              <span>Docker-Container Betrieb</span>
            </h2>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" onClick={() => copyText("cmd", "docker compose up -d --build")}>
                {copiedCmd === "cmd" ? <Check size={14} /> : <Copy size={14} />}
                <span>Start-Befehl kopieren</span>
              </button>
              <button type="button" className="primary" onClick={downloadCompose}>
                <Download size={14} />
                <span>docker-compose.yml herunterladen</span>
              </button>
            </div>
          </div>

          <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 20, fontSize: 13.5 }}>
              <div>
                <span style={{ color: "var(--text-dim)" }}>Laufzeit: </span>
                <strong>{caps?.inDocker ? "Docker-Container aktiv" : "Direktbetrieb (Docker-ready)"}</strong>
              </div>
              <div>
                <span style={{ color: "var(--text-dim)" }}>FFmpeg / FFprobe: </span>
                <strong style={{ color: caps?.ffmpegAvailable ? "var(--success)" : "var(--danger)" }}>
                  {caps?.ffmpegAvailable ? "Verfügbar (H.264 / H.265 / MP4)" : "Fehlt"}
                </strong>
              </div>
              <div>
                <span style={{ color: "var(--text-dim)" }}>CPU-Kerne: </span>
                <strong>
                  {caps?.cpuCount ?? "—"} (Optimizer nutzt {caps?.threads ?? 1})
                </strong>
              </div>
            </div>

            <p className="hint" style={{ margin: 0 }}>
              Im Projekt liegt ein fertiges Multi-Stage-<code>Dockerfile</code> inklusive FFmpeg, Prisma-Migration und Healthcheck.
              Mit <code>./setup-docker.sh</code> oder <code>docker compose up -d --build</code> startet movpot komplett isoliert im Container.
            </p>

            <pre
              style={{
                margin: 0,
                padding: 14,
                borderRadius: "var(--radius)",
                background: "rgba(0,0,0,0.45)",
                border: "1px solid var(--border-soft)",
                fontSize: 12.5,
                lineHeight: 1.55,
                overflowX: "auto",
                color: "rgba(255,255,255,0.88)",
              }}
            >
              {DOCKER_COMPOSE_SNIPPET}
            </pre>
          </div>
        </div>
      </div>
    </>
  );
}
