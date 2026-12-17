import { CheckCircle2, Clock, MessageSquare, Send, Trash2, User, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api, MediaRequest, RequestKind, RequestStatus } from "../api/client";

const KIND_LABEL: Record<RequestKind, string> = {
  MOVIE: "Film",
  SERIES: "Serie",
  YOUTUBE: "YouTube",
  CHANNEL: "Sender / Playlist",
  OTHER: "Sonstiges",
};

const STATUS_LABEL: Record<RequestStatus, string> = {
  OPEN: "Offen",
  APPROVED: "In Arbeit",
  FULFILLED: "Verfügbar",
  DECLINED: "Abgelehnt",
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function RequestsPage() {
  const [items, setItems] = useState<MediaRequest[]>([]);
  const [filter, setFilter] = useState<"ALL" | RequestStatus>("ALL");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  async function refresh() {
    const list = await api.requests();
    setItems(list);
    setNotes((prev) => {
      const next = { ...prev };
      for (const r of list) {
        if (next[r.id] === undefined) next[r.id] = r.adminNote ?? "";
      }
      return next;
    });
  }

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  const [savedId, setSavedId] = useState<string | null>(null);

  async function updateStatus(req: MediaRequest, status: RequestStatus) {
    setBusyId(req.id);
    try {
      const updated = await api.updateRequest(req.id, {
        status,
        adminNote: (notes[req.id] ?? "").trim() || null,
      });
      setItems((prev) => prev.map((x) => (x.id === req.id ? updated : x)));
      window.dispatchEvent(new Event("movpot:requests-updated"));
    } finally {
      setBusyId(null);
    }
  }

  async function saveNoteOnly(req: MediaRequest) {
    setBusyId(req.id);
    try {
      const updated = await api.updateRequest(req.id, {
        adminNote: (notes[req.id] ?? "").trim() || null,
      });
      setItems((prev) => prev.map((x) => (x.id === req.id ? updated : x)));
      setSavedId(req.id);
      window.setTimeout(() => setSavedId((cur) => (cur === req.id ? null : cur)), 2000);
    } finally {
      setBusyId(null);
    }
  }

  async function remove(id: string) {
    setBusyId(id);
    try {
      await api.deleteRequest(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      window.dispatchEvent(new Event("movpot:requests-updated"));
    } finally {
      setBusyId(null);
    }
  }

  const counts = {
    ALL: items.length,
    OPEN: items.filter((i) => i.status === "OPEN").length,
    APPROVED: items.filter((i) => i.status === "APPROVED").length,
    FULFILLED: items.filter((i) => i.status === "FULFILLED").length,
    DECLINED: items.filter((i) => i.status === "DECLINED").length,
  };

  const visible = filter === "ALL" ? items : items.filter((i) => i.status === filter);

  return (
    <div>
      <div className="main-header">
        <div>
          <h1>
            <MessageSquare size={22} style={{ color: "var(--accent)" }} />
            <span>Nutzer-Anfragen & Tickets</span>
          </h1>
          <p className="hint" style={{ margin: "6px 0 0" }}>
            Wünsche deiner Endnutzer für Filme, Serien, YouTube-Links oder Sender — direkt beantworten und abhaken.
          </p>
        </div>
      </div>

      <div className="content">
      <div className="req-filters">
        {(["ALL", "OPEN", "APPROVED", "FULFILLED", "DECLINED"] as const).map((st) => (
          <button
            key={st}
            type="button"
            className={filter === st ? "req-filter-btn active" : "req-filter-btn"}
            onClick={() => setFilter(st)}
          >
            <span>{st === "ALL" ? "Alle" : STATUS_LABEL[st]}</span>
            <span className="req-filter-count">{counts[st]}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="card" style={{ textAlign: "center", padding: "36px 20px", color: "var(--text-dim)" }}>
          Aktuell keine Anfragen in dieser Ansicht.
        </div>
      ) : (
        <div className="req-list">
          {visible.map((req) => (
            <div key={req.id} className="card req-card">
              <div className="req-head">
                <div className="req-meta-left">
                  <span className="req-kind">{KIND_LABEL[req.kind] ?? req.kind}</span>
                  <span className={`req-status ${req.status.toLowerCase()}`}>
                    {req.status === "FULFILLED" ? (
                      <CheckCircle2 size={12} />
                    ) : req.status === "DECLINED" ? (
                      <XCircle size={12} />
                    ) : (
                      <Clock size={12} />
                    )}
                    <span>{STATUS_LABEL[req.status]}</span>
                  </span>
                  <span className="req-user">
                    <User size={12} />
                    <span>{req.user?.username ?? "Profil"}</span>
                  </span>
                </div>
                <span className="req-date">{formatDate(req.createdAt)}</span>
              </div>

              <div className="req-title">{req.title}</div>
              {req.details && <p className="req-details">{req.details}</p>}

              <div className="req-reply-row">
                <input
                  type="text"
                  value={notes[req.id] ?? ""}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [req.id]: e.target.value }))}
                  placeholder="Antwort an den Nutzer (optional)…"
                />
                <button
                  type="button"
                  disabled={busyId === req.id}
                  onClick={() => saveNoteOnly(req)}
                  title="Antwort speichern"
                >
                  <Send size={13} />
                  <span>{savedId === req.id ? "Gespeichert" : "Antwort speichern"}</span>
                </button>
              </div>

              <div className="req-actions">
                <button
                  type="button"
                  className={req.status === "APPROVED" ? "primary" : undefined}
                  disabled={busyId === req.id}
                  onClick={() => updateStatus(req, "APPROVED")}
                >
                  <Clock size={13} />
                  <span>In Arbeit</span>
                </button>
                <button
                  type="button"
                  className={req.status === "FULFILLED" ? "primary" : undefined}
                  disabled={busyId === req.id}
                  onClick={() => updateStatus(req, "FULFILLED")}
                >
                  <CheckCircle2 size={13} />
                  <span>Verfügbar</span>
                </button>
                <button
                  type="button"
                  className={req.status === "DECLINED" ? "danger" : undefined}
                  disabled={busyId === req.id}
                  onClick={() => updateStatus(req, "DECLINED")}
                >
                  <XCircle size={13} />
                  <span>Ablehnen</span>
                </button>
                <button
                  type="button"
                  className="danger"
                  style={{ marginLeft: "auto" }}
                  disabled={busyId === req.id}
                  onClick={() => remove(req.id)}
                  title="Ticket löschen"
                >
                  <Trash2 size={13} />
                  <span>Löschen</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      </div>
    </div>
  );
}
