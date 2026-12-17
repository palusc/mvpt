import {
  ArrowLeftRight,
  Bookmark,
  Check,
  CheckCircle2,
  Clock,
  History,
  Laptop,
  Monitor,
  Smartphone,
  MessageSquarePlus,
  Send,
  SlidersHorizontal,
  Trash2,
  Tv,
  XCircle,
} from "lucide-react";
import { FormEvent, useContext, useEffect, useState } from "react";
import WatchlistView from "../components/WatchlistView";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  api,
  clearToken,
  getCached,
  getProfilePrefs,
  getSession,
  HistoryItem,
  Account,
  MediaRequest,
  RequestKind,
  RequestStatus,
  saveProfilePrefs,
  setCached,
  setToken,
  Settings as AppSettings,
} from "../api/client";
import MediaCard from "../components/MediaCard";
import { AvatarPicker, getProfileAvatarStyle, ProfileAvatarContent } from "../components/ProfileAvatar";
import PWAInstallButton from "../components/PWAInstallButton";
import TopNav from "../components/TopNav";
import { useViewMode } from "../hooks/useTvMode";
import { LangCode, LANGUAGES, useI18n } from "../i18n";
import { isWatchPartyPreferred, SettingsContext, setWatchPartyPreferred, useEnabledModules } from "../useSettings";
import { useWatchlist } from "../useWatchlist";

type MySpaceTab = "history" | "watchlist" | "requests" | "settings";

const REQUEST_KINDS: { id: RequestKind; label: string }[] = [
  { id: "MOVIE", label: "Film" },
  { id: "SERIES", label: "Serie" },
  { id: "YOUTUBE", label: "YouTube" },
  { id: "CHANNEL", label: "Sender / Playlist" },
  { id: "OTHER", label: "Sonstiges" },
];

const STATUS_META: Record<RequestStatus, { label: string; cls: string }> = {
  OPEN: { label: "Offen", cls: "open" },
  APPROVED: { label: "In Arbeit", cls: "approved" },
  FULFILLED: { label: "Verfügbar", cls: "fulfilled" },
  DECLINED: { label: "Abgelehnt", cls: "declined" },
};

function formatWatchedWhen(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 2) return "Gerade eben";
  if (min < 60) return `vor ${min} Min.`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `vor ${hrs} Std.`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return "Gestern";
  if (days < 7) return `vor ${days} Tagen`;
  return new Date(iso).toLocaleDateString();
}

function kindLabel(kind: RequestKind): string {
  return REQUEST_KINDS.find((k) => k.id === kind)?.label ?? kind;
}

export default function MySpacePage({ settings }: { settings: AppSettings }) {
  const { lang, setLang, t } = useI18n();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { mode: viewMode, setMode: setViewMode } = useViewMode();
  const mods = useEnabledModules();
  const adminParty = useContext(SettingsContext).enabledModules?.watchParty ?? true;
  const [partyOn, setPartyOn] = useState(isWatchPartyPreferred);
  const watchlist = useWatchlist();
  const session = getSession();

  const isTabAllowed = (tName: MySpaceTab) =>
    tName === "settings" ||
    (tName === "history" && mods.history) ||
    (tName === "watchlist" && mods.watchlist) ||
    (tName === "requests" && mods.requests);

  const defaultTab: MySpaceTab = mods.history
    ? "history"
    : mods.watchlist
      ? "watchlist"
      : mods.requests
        ? "requests"
        : "settings";

  const initialTab = ((): MySpaceTab => {
    const q = searchParams.get("tab");
    if ((q === "watchlist" || q === "requests" || q === "settings" || q === "history") && isTabAllowed(q)) {
      return q;
    }
    return defaultTab;
  })();

  const [tab, setTab] = useState<MySpaceTab>(initialTab);
  const [account, setAccount] = useState<Account | null>(null);
  const [name, setName] = useState(session?.name ?? "");
  const [avatar, setAvatar] = useState<string | null>(session?.avatar ?? null);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);

  const [prefs, setPrefs] = useState(() => getProfilePrefs());
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>(() => getCached("watchHistory", []));
  const [historyLoaded, setHistoryLoaded] = useState(() => getCached<HistoryItem[]>("watchHistory", []).length > 0);

  // Requests / Tickets state
  const [requests, setRequests] = useState<MediaRequest[]>(() => getCached("requests", []));
  const [reqKind, setReqKind] = useState<RequestKind>(() => {
    const k = searchParams.get("kind");
    return k === "MOVIE" || k === "SERIES" || k === "YOUTUBE" || k === "CHANNEL" || k === "OTHER" ? k : "MOVIE";
  });
  const [reqTitle, setReqTitle] = useState(() => searchParams.get("title") ?? "");
  const [reqDetails, setReqDetails] = useState("");
  const [reqSending, setReqSending] = useState(false);
  const [reqSuccess, setReqSuccess] = useState(false);
  const [reqError, setReqError] = useState<string | null>(null);

  useEffect(() => {
    const q = searchParams.get("tab");
    if (q === "watchlist" || q === "requests" || q === "settings" || q === "history") {
      setTab(isTabAllowed(q) ? q : defaultTab);
    } else if (!isTabAllowed(tab)) {
      setTab(defaultTab);
    }
    const k = searchParams.get("kind");
    if (k === "MOVIE" || k === "SERIES" || k === "YOUTUBE" || k === "CHANNEL" || k === "OTHER") {
      setReqKind(k);
    }
    const prefillTitle = searchParams.get("title");
    if (prefillTitle) setReqTitle(prefillTitle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, mods.history, mods.watchlist, mods.requests]);

  function selectTab(next: MySpaceTab) {
    setTab(next);
    setSearchParams(next === "history" ? {} : { tab: next }, { replace: true });
  }

  useEffect(() => {
    api
      .me()
      .then((me) => {
        setAccount(me);
        setName(me.username);
        setAvatar(me.avatar ?? null);
      })
      .catch(() => {});
    api
      .watchHistory()
      .then(setHistoryItems)
      .catch(() => {})
      .finally(() => setHistoryLoaded(true));
    api
      .requests()
      .then(setRequests)
      .catch(() => {});
  }, []);

  async function selectAvatar(nextAvatar: string | null) {
    setAvatar(nextAvatar);
    setProfileErr(null);
    try {
      const updated = await api.updateMe({ avatar: nextAvatar });
      setAccount(updated);
      if (updated.token) setToken(updated.token);
      setProfileMsg(t("savedChanges"));
      window.setTimeout(() => setProfileMsg(null), 2000);
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Fehler");
    }
  }

  async function saveAccount(e: FormEvent) {
    e.preventDefault();
    if (!account) return;
    setProfileErr(null);
    setProfileMsg(null);
    try {
      const trimmed = name.trim();
      const updated = await api.updateMe({
        ...(trimmed && trimmed !== account.username ? { username: trimmed } : {}),
        avatar,
      });
      setAccount(updated);
      if (updated.token) setToken(updated.token);
      setProfileMsg(t("savedChanges"));
      window.setTimeout(() => setProfileMsg(null), 2500);
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "Fehler");
    }
  }

  function updatePref<K extends keyof typeof prefs>(key: K, val: (typeof prefs)[K]) {
    const next = saveProfilePrefs({ [key]: val });
    setPrefs(next);
  }

  async function removeFromHistory(item: HistoryItem) {
    setHistoryItems((prev) => prev.filter((i) => i.id !== item.id));
    await api.clearProgress(item.id).catch(() => {});
  }

  async function clearAllHistory() {
    setHistoryItems([]);
    await api.clearHistory().catch(() => {});
  }

  async function submitRequest(e: FormEvent) {
    e.preventDefault();
    if (!reqTitle.trim()) return;
    setReqSending(true);
    setReqError(null);
    setReqSuccess(false);
    try {
      const created = await api.createRequest({
        kind: reqKind,
        title: reqTitle.trim(),
        details: reqDetails.trim() || undefined,
      });
      setRequests((prev) => {
        const next = [created, ...prev];
        setCached("requests", next);
        return next;
      });
      setReqTitle("");
      setReqDetails("");
      setReqSuccess(true);
      window.setTimeout(() => setReqSuccess(false), 3000);
    } catch (err) {
      setReqError(err instanceof Error ? err.message : "Anfrage konnte nicht gesendet werden.");
    } finally {
      setReqSending(false);
    }
  }

  async function cancelRequest(id: string) {
    setRequests((prev) => {
      const next = prev.filter((r) => r.id !== id);
      setCached("requests", next);
      return next;
    });
    await api.deleteRequest(id).catch(() => {});
  }

  const displayName = account?.username || session?.name || "Profil";
  const headerAvatarStyle = getProfileAvatarStyle(displayName, avatar);

  return (
    <div>
      <TopNav siteName={settings.siteName} watchlistCount={watchlist.ids.size} />
      <div className="container" style={{ paddingTop: 24 }}>
        <div className="ms-header">
          <div className="ms-identity">
            <div className="myspace-avatar" style={{ background: headerAvatarStyle.bg }}>
              <ProfileAvatarContent name={displayName} avatar={avatar} iconSize={28} />
            </div>
            <div>
              <h1>{displayName}</h1>
              <p>Dein persönlicher Bereich</p>
            </div>
          </div>
          <div className="ms-header-actions">
            <button
              type="button"
              className="ghost"
              onClick={() => {
                clearToken();
                navigate("/profiles");
              }}
            >
              <ArrowLeftRight size={15} />
              <span>Profil wechseln</span>
            </button>
          </div>
        </div>

        <div className="ms-tabs" role="tablist">
          {mods.history && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "history"}
              className={tab === "history" ? "ms-tab active" : "ms-tab"}
              onClick={() => selectTab("history")}
            >
              <History size={16} />
              <span>Verlauf</span>
              {historyItems.length > 0 && <span className="ms-tab-count">{historyItems.length}</span>}
            </button>
          )}
          {mods.watchlist && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "watchlist"}
              className={tab === "watchlist" ? "ms-tab active" : "ms-tab"}
              onClick={() => selectTab("watchlist")}
            >
              <Bookmark size={16} />
              <span>{t("myWatchlist")}</span>
              {watchlist.items.length > 0 && <span className="ms-tab-count">{watchlist.items.length}</span>}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === "settings"}
            className={tab === "settings" ? "ms-tab active" : "ms-tab"}
            onClick={() => selectTab("settings")}
          >
            <SlidersHorizontal size={16} />
            <span>Einstellungen</span>
          </button>
        </div>

        {tab === "history" && mods.history && (
          <section className="ms-panel">
            <div className="ms-panel-head">
              <div>
                <h2>Zuletzt gesehen</h2>
                <p>Alles, was du auf diesem Profil geschaut hast. Angefangene Titel findest du auch direkt auf der Startseite.</p>
              </div>
              {historyItems.length > 0 && (
                <button type="button" className="ghost" onClick={clearAllHistory}>
                  <Trash2 size={14} />
                  <span>Verlauf leeren</span>
                </button>
              )}
            </div>

            {historyItems.length > 0 ? (
              <div className="grid">
                {historyItems.map((item) => (
                  <MediaCard
                    key={item.id}
                    item={item}
                    onRemove={() => removeFromHistory(item)}
                    removeLabel="Aus Verlauf entfernen"
                  />
                ))}
              </div>
            ) : (
              historyLoaded && (
                <div className="empty-state">
                  Du hast noch nichts angeschaut. Starte einfach einen Film oder eine Folge auf der Startseite.
                </div>
              )
            )}
          </section>
        )}

        {tab === "watchlist" && mods.watchlist && (
          <section className="ms-panel">
            <WatchlistView />
          </section>
        )}

        {tab === "requests" && mods.requests && (
          <section className="ms-panel ms-req-layout">
            <div className="ms-settings-group">
              <h3>Neue Anfrage an den Admin</h3>
              <p className="ms-req-sub">
                Dir fehlt ein Film, eine Serie, ein YouTube-Link oder ein Sender? Schick einfach kurz ein Ticket ab.
              </p>
              <form onSubmit={submitRequest} className="myspace-form">
                <label>
                  <span>Kategorie</span>
                  <select value={reqKind} onChange={(e) => setReqKind(e.target.value as RequestKind)}>
                    {REQUEST_KINDS.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Titel oder Wunsch</span>
                  <input
                    value={reqTitle}
                    onChange={(e) => setReqTitle(e.target.value)}
                    placeholder="Filmname, Serie, YouTube-Link oder Thema"
                    maxLength={160}
                    required
                  />
                </label>
                <label>
                  <span>Zusätzliche Infos (optional)</span>
                  <textarea
                    rows={3}
                    value={reqDetails}
                    onChange={(e) => setReqDetails(e.target.value)}
                    placeholder="Erscheinungsjahr, Staffel, Sprache oder kurze Notiz"
                    maxLength={1000}
                  />
                </label>
                {reqError && <div className="error">{reqError}</div>}
                {reqSuccess && (
                  <div className="myspace-ok">
                    <Check size={14} />
                    <span>Anfrage gesendet — der Admin sieht dein Ticket sofort.</span>
                  </div>
                )}
                <div>
                  <button type="submit" className="primary" disabled={reqSending || reqTitle.trim().length < 2}>
                    <Send size={14} />
                    <span>{reqSending ? "Wird gesendet…" : "Anfrage senden"}</span>
                  </button>
                </div>
              </form>
            </div>

            <div>
              <h3 style={{ margin: "0 0 12px", fontSize: 17 }}>Meine Anfragen</h3>
              {requests.length === 0 ? (
                <div className="empty-state" style={{ marginTop: 0 }}>
                  Noch keine Anfragen gesendet.
                </div>
              ) : (
                <div className="ms-ticket-list">
                  {requests.map((req) => {
                    const st = STATUS_META[req.status] ?? STATUS_META.OPEN;
                    return (
                      <div key={req.id} className="ms-ticket-card">
                        <div className="ms-ticket-top">
                          <span className="ms-ticket-kind">{kindLabel(req.kind)}</span>
                          <span className={`ms-status-badge ${st.cls}`}>
                            {req.status === "FULFILLED" ? (
                              <CheckCircle2 size={12} />
                            ) : req.status === "DECLINED" ? (
                              <XCircle size={12} />
                            ) : (
                              <Clock size={12} />
                            )}
                            <span>{st.label}</span>
                          </span>
                        </div>
                        <div className="ms-ticket-title">{req.title}</div>
                        {req.details && <p className="ms-ticket-details">{req.details}</p>}
                        {req.adminNote && (
                          <div className="ms-admin-reply">
                            <strong>Antwort vom Admin:</strong> {req.adminNote}
                          </div>
                        )}
                        <div className="ms-ticket-foot">
                          <span>{formatWatchedWhen(req.createdAt)}</span>
                          {req.status === "OPEN" && (
                            <button type="button" className="ms-danger-link" onClick={() => cancelRequest(req.id)}>
                              Zurückziehen
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}

        {tab === "settings" && (
          <section className="ms-panel ms-settings-wrap">
            <div className="ms-panel-head ms-settings-head">
              <div>
                <h2>Einstellungen</h2>
                <p>Wiedergabe, Ansicht und Profil – gilt für dieses Profil bzw. dieses Gerät.</p>
              </div>
            </div>
            <div className="ms-settings-group">
              <h3>Wiedergabe & Sprache</h3>
              <div className="ms-setting-row">
                <div>
                  <strong>Sprache</strong>
                  <span>Sprache der Oberfläche für dieses Profil</span>
                </div>
                <select value={lang} onChange={(e) => setLang(e.target.value as LangCode)}>
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>

              <label className="ms-setting-row clickable">
                <div>
                  <strong>Nächste Folge automatisch starten</strong>
                  <span>Spielt bei Serien nahtlos die nächste Episode ab</span>
                </div>
                <input
                  type="checkbox"
                  className="ms-switch"
                  checked={prefs.autoNextEpisode}
                  onChange={(e) => updatePref("autoNextEpisode", e.target.checked)}
                />
              </label>

              <div className="ms-setting-row ms-view-row">
                <div>
                  <strong>Ansicht auf diesem Gerät</strong>
                  <span>Gilt nur für dieses Gerät. „TV“ aktiviert große Oberfläche und Steuerung per Fernbedienung (Pfeiltasten, OK, Zurück).</span>
                </div>
                <div className="ms-view-seg" role="radiogroup" aria-label="Ansicht">
                  {(
                    [
                      ["auto", "Automatisch", Monitor],
                      ["desktop", "Laptop", Laptop],
                      ["mobile", "Handy", Smartphone],
                      ["tv", "Fernseher", Tv],
                    ] as const
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={viewMode === id}
                      className={viewMode === id ? "ms-view-opt active" : "ms-view-opt"}
                      onClick={() => setViewMode(id)}
                    >
                      <Icon size={18} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {adminParty && (
                <label className="ms-setting-row clickable">
                  <div>
                    <strong>Watch Party</strong>
                    <span>Gemeinsam schauen mit Freunden – standardmäßig aus, hier einschalten</span>
                  </div>
                  <input
                    type="checkbox"
                    className="ms-switch"
                    checked={partyOn}
                    onChange={(e) => {
                      setWatchPartyPreferred(e.target.checked);
                      setPartyOn(e.target.checked);
                    }}
                  />
                </label>
              )}

              <div className="ms-setting-row">
                <div>
                  <strong>App auf diesem Gerät</strong>
                  <span>Öffne {settings.siteName} wie eine eigene App auf Handy, Tablet oder TV</span>
                </div>
                <PWAInstallButton />
              </div>
            </div>

            <div className="ms-settings-group">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                <h3 style={{ margin: 0 }}>Profil</h3>
              </div>
              <form onSubmit={saveAccount} className="myspace-form">
                <div>
                  <span style={{ display: "block", fontSize: 13, color: "var(--text-dim)", marginBottom: 8 }}>
                    Profil-Icon
                  </span>
                  <AvatarPicker name={name || displayName} value={avatar} onChange={selectAvatar} />
                </div>
                <label>
                  <span>Profilname</span>
                  <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} required />
                </label>
                {profileErr && <div className="error">{profileErr}</div>}
                {profileMsg && (
                  <div className="myspace-ok">
                    <Check size={14} />
                    <span>{profileMsg}</span>
                  </div>
                )}
                <div className="myspace-btn-row">
                  <button type="submit" className="primary" disabled={!account}>
                    <Check size={15} />
                    <span>{t("save")}</span>
                  </button>
                </div>
              </form>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
