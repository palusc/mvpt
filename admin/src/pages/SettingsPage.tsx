import {
  Check,
  Code2,
  Cpu,
  Download,
  Globe,
  HardDriveDownload,
  KeyRound,
  LayoutGrid,
  Lock,
  Palette,
  RotateCcw,
  Save,
  Search,
  Server,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Webhook,
  Wrench,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { api, EnabledModules, setToken, Settings } from "../api/client";
import { LangCode, LANGUAGES, useI18n } from "../i18n";
import { applyTheme, CSS_SNIPPETS, THEME_PRESETS, ThemePreset } from "../theme";
import { DEFAULT_MODULES, DEFAULT_SETTINGS } from "../useSettings";

type SettingsTab = "general" | "modules" | "appearance" | "media" | "backup";

const MODULE_GROUPS: {
  title: string;
  desc: string;
  items: { key: keyof EnabledModules; label: string; desc: string }[];
}[] = [
  {
    title: "Bereiche & Tabs",
    desc: "Steuere, welche Bereiche in der Hauptnavigation und als Seiten für Zuschauer sichtbar sind.",
    items: [
      { key: "movies", label: "Filme", desc: "Tab „Filme“ und Film-Übersicht" },
      { key: "series", label: "Serien", desc: "Tab „Serien“ und Serien-Übersicht" },
      { key: "liveTv", label: "Live TV", desc: "Tab „Live TV“, Sender und TV-Guide" },
      { key: "playlists", label: "Playlists", desc: "Tab „Playlists“ und kuratierte Regale" },
      { key: "youtube", label: "YouTube", desc: "Tab „YouTube“ mit eingebetteten Videos & Playlists" },
      { key: "mediathek", label: "Mediathek", desc: "Tab „Mediathek“ — ARD, ZDF, 3sat & arte durchsuchen" },
      { key: "iptv", label: "IPTV", desc: "Tab „IPTV“ — Sender aus importierten M3U-Playlists" },
      { key: "photos", label: "Fotos", desc: "Tab „Fotos“ — Bild-Bibliotheken als Raster & Lightbox" },
    ],
  },
  {
    title: "Tools & Funktionen",
    desc: "Aktiviere oder deaktiviere optionale Komfort- und Community-Funktionen für alle Profile.",
    items: [
      { key: "watchParty", label: "Watch Party", desc: "Gemeinsam schauen, Lobby, Raumcodes, Chat & Reaktionen" },
      { key: "requests", label: "Wünsche & Anfragen", desc: "Nutzer können Filme, Serien oder Sender beim Admin anfragen" },
      { key: "surpriseMe", label: "Überrasch mich", desc: "Animiertes Cover-Roulette im Profil-Menü" },
      { key: "watchlist", label: "Watchlist", desc: "Merkliste im Profil-Menü, in der Vorschau und in Mein Bereich" },
      { key: "history", label: "Verlauf & Weiterschauen", desc: "Zuletzt gesehen im Profil-Menü und in Mein Bereich" },
    ],
  },
];

interface SearchEntry {
  tab: SettingsTab;
  tabLabel: string;
  title: string;
  desc: string;
  keywords: string;
}

const SEARCH_INDEX: SearchEntry[] = [
  {
    tab: "general",
    tabLabel: "Allgemein",
    title: "Name der Instanz",
    desc: "Titel deiner movpot-Instanz in Navigation & Login",
    keywords: "name titel instanz site branding",
  },
  {
    tab: "general",
    tabLabel: "Allgemein",
    title: "Standard-Sprache",
    desc: "Deutsch, English, Français, Español, Русский, Português, Italiano",
    keywords: "sprache language deutsch englisch i18n",
  },
  {
    tab: "general",
    tabLabel: "Allgemein",
    title: "Family-PIN & Admin-Passwort",
    desc: "Einmaliger Family-PIN für die Profilauswahl und Admin-Passwort ändern",
    keywords: "passwort password pin family familie admin zuschauer login heimnetz zugang",
  },
  {
    tab: "modules",
    tabLabel: "Module & Tools",
    title: "Bereiche & Tabs an-/ausschalten",
    desc: "Filme, Serien, Live TV, Playlists und YouTube einzeln aktivieren oder ausblenden",
    keywords: "module tabs filme serien tv live playlists youtube ausblenden aktivieren deaktivieren",
  },
  {
    tab: "modules",
    tabLabel: "Module & Tools",
    title: "Tools & Funktionen steuern",
    desc: "Watch Party, Wünsche/Anfragen, Überrasch mich, Watchlist und Verlauf ein-/ausschalten",
    keywords: "tools watch party anfragen wünsche überrasch mich watchlist verlauf funktionen",
  },
  {
    tab: "appearance",
    tabLabel: "Design & CSS",
    title: "Farb-Presets & Farben",
    desc: "1-Klick-Themes, Akzentfarbe, Hintergrund, Kartenfarbe & Ecken-Rundung",
    keywords: "design theme preset farbe akzent hintergrund radius rundung dark",
  },
  {
    tab: "appearance",
    tabLabel: "Design & CSS",
    title: "Eigenes CSS (.css Upload & Editor)",
    desc: "Eigene .css-Datei hochladen, herunterladen oder direkt bearbeiten",
    keywords: "css custom style stylesheet upload datei editor variablen",
  },
  {
    tab: "media",
    tabLabel: "Server & Medien",
    title: "GPU Hardware-Transcoding",
    desc: "NVIDIA NVENC, VA-API, Intel QSV, Apple VideoToolbox oder CPU",
    keywords: "gpu hardware transcoding nvenc vaapi qsv videotoolbox ffmpeg",
  },
  {
    tab: "media",
    tabLabel: "Server & Medien",
    title: "Standard-Streaming-Qualität",
    desc: "Automatische optimale Qualität oder maximale Auflösung für alle Zuschauer festlegen",
    keywords: "qualität auflösung streaming 1080p 720p 480p original optimal bitrate",
  },
  {
    tab: "media",
    tabLabel: "Server & Medien",
    title: "Automatische Metadaten & Cover (Auto-Load)",
    desc: "Cover, Beschreibung, Bewertung, Genres & Episoden automatisch beim Scannen laden",
    keywords: "metadaten cover poster scraper auto load tmdb tvmaze itunes",
  },
  {
    tab: "media",
    tabLabel: "Server & Medien",
    title: "TMDB API-Key (optional)",
    desc: "Optionaler TMDB-Schlüssel für noch detailliertere Film- & Seriencover",
    keywords: "tmdb api key schlüssel cover metadaten",
  },
  {
    tab: "media",
    tabLabel: "Server & Medien",
    title: "Webhooks (Home Assistant / Discord / n8n)",
    desc: "Ereignisse beim Bibliotheks-Scan und Wiedergabestart senden",
    keywords: "webhook home assistant discord n8n automation benachrichtigung",
  },
  {
    tab: "backup",
    tabLabel: "Backup (.mvpt)",
    title: "Backup exportieren & importieren (.mvpt)",
    desc: "Komplette Sicherung inkl. Design, CSS, Bibliotheken, Sender, Playlists & YouTube",
    keywords: "backup export import mvpt sichern wiederherstellen konfiguration",
  },
];

export default function SettingsPage() {
  const { setLang, t } = useI18n();
  const [tab, setTab] = useState<SettingsTab>("general");
  const [searchQuery, setSearchQuery] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  const [tmdbApiKey, setTmdbApiKey] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [detectedHw, setDetectedHw] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showCss, setShowCss] = useState(false);

  const [exportBusy, setExportBusy] = useState(false);
  const [exportKeys, setExportKeys] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [configMsg, setConfigMsg] = useState<string | null>(null);
  const [configErr, setConfigErr] = useState<string | null>(null);
  const [cssMsg, setCssMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cssFileInputRef = useRef<HTMLInputElement>(null);

  // Access credentials state (Family-PIN & Admin-Passwort)
  const [familyPinSet, setFamilyPinSet] = useState(false);
  const [familyPinEnvManaged, setFamilyPinEnvManaged] = useState(false);
  const [adminPwEnvManaged, setAdminPwEnvManaged] = useState(false);
  const [newFamilyPin, setNewFamilyPin] = useState("");
  const [familyBusy, setFamilyBusy] = useState(false);
  const [familyMsg, setFamilyMsg] = useState<string | null>(null);
  const [familyErr, setFamilyErr] = useState<string | null>(null);

  const [currentAdminPw, setCurrentAdminPw] = useState("");
  const [newAdminPw, setNewAdminPw] = useState("");
  const [confirmAdminPw, setConfirmAdminPw] = useState("");
  const [adminPwBusy, setAdminPwBusy] = useState(false);
  const [adminPwMsg, setAdminPwMsg] = useState<string | null>(null);
  const [adminPwErr, setAdminPwErr] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.settings(), api.settingsAdminMeta().catch(() => null)]).then(([res, meta]) => {
      const merged: Settings = {
        ...DEFAULT_SETTINGS,
        ...res,
        enabledModules: { ...DEFAULT_MODULES, ...(res.enabledModules ?? {}) },
      };
      setSettings(merged);
      setSavedSnapshot(merged);
      setFamilyPinSet(Boolean(res.familyPinSet));
      if (merged.customCss.trim()) setShowCss(true);
      if (meta) {
        setWebhookUrl(meta.webhookUrl ?? "");
        setDetectedHw(meta.hwAccelDetected ?? []);
        setFamilyPinSet(Boolean(meta.familyPinSet));
        setFamilyPinEnvManaged(Boolean(meta.familyPinEnvManaged));
        setAdminPwEnvManaged(Boolean(meta.adminPasswordEnvManaged));
      }
      applyTheme(merged);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (savedSnapshot) applyTheme(savedSnapshot);
    };
  }, [savedSnapshot]);

  const searchHits = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return SEARCH_INDEX.filter((item) =>
      `${item.title} ${item.desc} ${item.keywords} ${item.tabLabel}`.toLowerCase().includes(q),
    );
  }, [searchQuery]);

  function updateField<K extends keyof Settings>(key: K, value: Settings[K], markCustomPreset = false) {
    setSettings((prev) => {
      if (!prev) return prev;
      const next: Settings = {
        ...prev,
        [key]: value,
        ...(markCustomPreset ? { themePreset: "custom" } : {}),
      };
      applyTheme(next);
      return next;
    });
  }

  function applyPreset(preset: ThemePreset) {
    setSettings((prev) => {
      if (!prev) return prev;
      const next: Settings = {
        ...prev,
        themePreset: preset.id,
        bgColor: preset.bgColor,
        surfaceColor: preset.surfaceColor,
        accentColor: preset.accentColor,
        borderRadius: preset.borderRadius,
      };
      applyTheme(next);
      return next;
    });
  }

  function resetThemeToDefault() {
    const cinema = THEME_PRESETS[0];
    setSettings((prev) => {
      if (!prev) return prev;
      const next: Settings = {
        ...prev,
        themePreset: cinema.id,
        bgColor: cinema.bgColor,
        surfaceColor: cinema.surfaceColor,
        accentColor: cinema.accentColor,
        borderRadius: cinema.borderRadius,
        customCss: "",
      };
      applyTheme(next);
      return next;
    });
  }

  function appendSnippet(code: string) {
    if (!settings) return;
    setShowCss(true);
    const prefix = settings.customCss.trim() ? `${settings.customCss.trimEnd()}\n\n` : "";
    updateField("customCss", `${prefix}${code}`);
  }

  async function handleCssFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setCssMsg(null);
    if (file.size > 50_000) {
      setError("CSS-Datei ist zu groß (max. 50 KB).");
      return;
    }
    const text = await file.text();
    if (/<\/style|<script|javascript:|expression\s*\(/i.test(text)) {
      setError("Die CSS-Datei enthält nicht erlaubte Ausdrücke.");
      return;
    }
    setShowCss(true);
    updateField("customCss", text);
    setCssMsg(`„${file.name}“ geladen — Live-Vorschau aktiv. Klicke oben auf Speichern, um es dauerhaft zu sichern.`);
  }

  function handleCssFileDownload() {
    if (!settings) return;
    const blob = new Blob([settings.customCss || ""], { type: "text/css;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "movpot-theme.css";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function save() {
    if (!settings) return;
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      const updated = await api.updateSettings({
        siteName: settings.siteName,
        accentColor: settings.accentColor,
        themePreset: settings.themePreset,
        bgColor: settings.bgColor,
        surfaceColor: settings.surfaceColor,
        borderRadius: settings.borderRadius,
        customCss: settings.customCss,
        language: settings.language,
        hwAccel: settings.hwAccel ?? "auto",
        defaultQuality: settings.defaultQuality ?? "original",
        enabledModules: { ...DEFAULT_MODULES, ...(settings.enabledModules ?? {}) },
        autoMetadata: settings.autoMetadata ?? true,
        webhookUrl,
        ...(tmdbApiKey.trim() ? { tmdbApiKey: tmdbApiKey.trim() } : {}),
      });
      const merged: Settings = {
        ...DEFAULT_SETTINGS,
        ...updated,
        enabledModules: { ...DEFAULT_MODULES, ...(updated.enabledModules ?? {}) },
      };
      setSettings(merged);
      setSavedSnapshot(merged);
      applyTheme(merged);
      if (merged.language) setLang(merged.language as LangCode);
      setTmdbApiKey("");
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Speichern");
    } finally {
      setSaving(false);
    }
  }

  async function clearTmdbKey() {
    setSaving(true);
    try {
      const updated = await api.updateSettings({ tmdbApiKey: "" });
      setSettings({ ...DEFAULT_SETTINGS, ...updated });
      setTmdbApiKey("");
    } finally {
      setSaving(false);
    }
  }

  async function saveFamilyPin(e: FormEvent) {
    e.preventDefault();
    const trimmed = newFamilyPin.trim();
    setFamilyErr(null);
    setFamilyMsg(null);
    if (trimmed.length < 4) {
      setFamilyErr("Family-PIN muss mindestens 4 Zeichen haben.");
      return;
    }
    setFamilyBusy(true);
    try {
      const res = await api.setFamilyPassword(trimmed);
      setFamilyPinSet(res.familyPinSet);
      setNewFamilyPin("");
      setFamilyMsg("Family-PIN gespeichert — alle Geräte müssen ihn einmalig neu eingeben.");
    } catch (err) {
      setFamilyErr(err instanceof Error ? err.message : "Family-PIN konnte nicht gespeichert werden.");
    } finally {
      setFamilyBusy(false);
    }
  }

  async function removeFamilyPin() {
    setFamilyErr(null);
    setFamilyMsg(null);
    setFamilyBusy(true);
    try {
      const res = await api.setFamilyPassword(null);
      setFamilyPinSet(res.familyPinSet);
      setNewFamilyPin("");
      setFamilyMsg("Family-PIN entfernt — Profilauswahl ist ohne PIN erreichbar.");
    } catch (err) {
      setFamilyErr(err instanceof Error ? err.message : "Family-PIN konnte nicht entfernt werden.");
    } finally {
      setFamilyBusy(false);
    }
  }

  async function saveAdminPassword(e: FormEvent) {
    e.preventDefault();
    setAdminPwErr(null);
    setAdminPwMsg(null);
    if (newAdminPw.length < 8) {
      setAdminPwErr("Das neue Admin-Passwort muss mindestens 8 Zeichen haben.");
      return;
    }
    if (newAdminPw !== confirmAdminPw) {
      setAdminPwErr("Die neuen Passwörter stimmen nicht überein.");
      return;
    }
    setAdminPwBusy(true);
    try {
      const res = await api.changeAdminPassword(currentAdminPw, newAdminPw);
      setToken(res.token);
      setCurrentAdminPw("");
      setNewAdminPw("");
      setConfirmAdminPw("");
      setAdminPwMsg("Admin-Passwort geändert.");
    } catch (err) {
      setAdminPwErr(err instanceof Error ? err.message : "Admin-Passwort konnte nicht geändert werden.");
    } finally {
      setAdminPwBusy(false);
    }
  }

  async function handleExport() {
    setConfigErr(null);
    setConfigMsg(null);
    setExportBusy(true);
    try {
      const { blob, filename } = await api.exportConfig(exportKeys);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setConfigMsg(`Konfiguration als „${filename}“ heruntergeladen.`);
    } catch (err) {
      setConfigErr(err instanceof Error ? err.message : "Export fehlgeschlagen");
    } finally {
      setExportBusy(false);
    }
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setConfigErr(null);
    setConfigMsg(null);
    setImportBusy(true);
    try {
      const raw = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error("Die ausgewählte Datei ist keine gültige .mvpt-Konfigurationsdatei.");
      }
      const res = await api.importConfig(parsed, importMode);
      const updated = await api.settings();
      const merged = { ...DEFAULT_SETTINGS, ...updated };
      setSettings(merged);
      setSavedSnapshot(merged);
      applyTheme(merged);
      const parts = [
        `${res.channelsImported} Sender`,
        `${res.playlistsImported} Playlists`,
        `${res.librariesImported} Bibliotheken`,
      ];
      if (res.youtubeImported && res.youtubeImported > 0) {
        parts.push(`${res.youtubeImported} YouTube-Einträge`);
      }
      if (res.librariesSkipped > 0) {
        parts.push(`${res.librariesSkipped} Bibliothek(en) außerhalb von MEDIA_ROOT übersprungen`);
      }
      setConfigMsg(`Backup importiert (inkl. Design & CSS): ${parts.join(", ")}.`);
    } catch (err) {
      setConfigErr(err instanceof Error ? err.message : "Import fehlgeschlagen");
    } finally {
      setImportBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  if (!settings) {
    return (
      <div className="content">
        <p className="hint">{t("loading")}</p>
      </div>
    );
  }

  return (
    <div className="page-enter">
      <div className="main-header">
        <h1>{t("settingsTitle")}</h1>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          {saved && (
            <span className="success-msg">
              <Check size={14} />
              <span>{t("saved")}</span>
            </span>
          )}
          <button className="primary" onClick={save} disabled={saving}>
            <Save size={15} />
            <span>{saving ? t("saving") : t("save")}</span>
          </button>
        </div>
      </div>

      <div className="content">
        {error && (
          <div className="error" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}

        {/* Settings Live Search */}
        <div className="settings-search-box">
          <Search size={16} />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Einstellungen durchsuchen (CSS, GPU, Passwort, TMDB, Webhook, Backup…)"
          />
          {searchQuery && (
            <button
              type="button"
              className="settings-search-clear"
              onClick={() => setSearchQuery("")}
              aria-label="Suche leeren"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {searchQuery.trim() && (
          <div className="settings-search-results">
            {searchHits.length === 0 ? (
              <p className="hint" style={{ margin: 0 }}>
                Keine passende Einstellung gefunden.
              </p>
            ) : (
              searchHits.map((hit) => (
                <button
                  key={`${hit.tab}-${hit.title}`}
                  type="button"
                  className="settings-hit-card"
                  onClick={() => {
                    setTab(hit.tab);
                    if (hit.title.includes("CSS")) setShowCss(true);
                    setSearchQuery("");
                  }}
                >
                  <span className="settings-hit-tab">{hit.tabLabel}</span>
                  <span className="settings-hit-title">{hit.title}</span>
                  <span className="settings-hit-desc">{hit.desc}</span>
                </button>
              ))
            )}
          </div>
        )}

        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "general"}
            className={`tab-btn${tab === "general" ? " active" : ""}`}
            onClick={() => setTab("general")}
          >
            <Wrench size={15} />
            <span>{t("generalTitle")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "modules"}
            className={`tab-btn${tab === "modules" ? " active" : ""}`}
            onClick={() => setTab("modules")}
          >
            <LayoutGrid size={15} />
            <span>Module &amp; Tools</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "appearance"}
            className={`tab-btn${tab === "appearance" ? " active" : ""}`}
            onClick={() => setTab("appearance")}
          >
            <Palette size={15} />
            <span>{t("appearanceTitle")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "media"}
            className={`tab-btn${tab === "media" ? " active" : ""}`}
            onClick={() => setTab("media")}
          >
            <Server size={15} />
            <span>Server &amp; Medien</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "backup"}
            className={`tab-btn${tab === "backup" ? " active" : ""}`}
            onClick={() => setTab("backup")}
          >
            <HardDriveDownload size={15} />
            <span>Backup (.mvpt)</span>
          </button>
        </div>

        {tab === "general" && (
          <div className="section page-enter" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            <div className="card form-grid">
              <div className="form-two-col">
                <label>
                  Name der Instanz
                  <input
                    value={settings.siteName}
                    onChange={(e) => updateField("siteName", e.target.value)}
                    maxLength={60}
                  />
                </label>

                <label>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Globe size={14} />
                    <span>{t("languageLabel")}</span>
                  </span>
                  <select value={settings.language} onChange={(e) => updateField("language", e.target.value)}>
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label} ({l.short})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <p className="hint" style={{ margin: 0 }}>
                Zuschauer wählen nach der einmaligen Family-PIN-Eingabe direkt ihr Profil — ohne eigenes Passwort.
                Profile verwalten unter{" "}
                <Link to="/users" style={{ color: "var(--accent)", textDecoration: "none" }}>
                  Profile
                </Link>
                .
              </p>
            </div>

            <div className="card form-grid">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: 16, display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <Lock size={15} style={{ color: "var(--accent)" }} />
                    <span>Family-PIN / Family-Passwort</span>
                  </h3>
                  <p className="hint" style={{ margin: "4px 0 0" }}>
                    Status: <strong style={{ color: "var(--text)" }}>{familyPinSet ? "Aktiv" : "Nicht gesetzt"}</strong>
                    {" · "}Einmalig pro Gerät erforderlich, bevor die Profilauswahl erscheint.
                  </p>
                </div>
              </div>

              {familyPinEnvManaged ? (
                <p className="hint" style={{ margin: 0 }}>
                  Wird aktuell über die Umgebungsvariable <code>FAMILY_PASSWORD</code> vorgegeben.
                </p>
              ) : (
                <form onSubmit={saveFamilyPin} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
                    <label style={{ flex: "1 1 260px", maxWidth: 380 }}>
                      {familyPinSet ? "Neuer Family-PIN / Passwort" : "Family-PIN / Passwort festlegen"}
                      <input
                        type="password"
                        value={newFamilyPin}
                        onChange={(e) => setNewFamilyPin(e.target.value)}
                        placeholder="Mind. 4 Zeichen oder Ziffern"
                        autoComplete="new-password"
                      />
                    </label>
                    <button
                      type="submit"
                      className="primary"
                      disabled={familyBusy || newFamilyPin.trim().length < 4}
                    >
                      <Save size={14} />
                      <span>{familyBusy ? "Speichere…" : "Family-PIN speichern"}</span>
                    </button>
                    {familyPinSet && (
                      <button
                        type="button"
                        className="danger"
                        disabled={familyBusy}
                        onClick={removeFamilyPin}
                      >
                        <Trash2 size={14} />
                        <span>Entfernen</span>
                      </button>
                    )}
                  </div>
                  {familyErr && <div className="error">{familyErr}</div>}
                  {familyMsg && (
                    <div className="success-msg">
                      <Check size={14} />
                      <span>{familyMsg}</span>
                    </div>
                  )}
                </form>
              )}
            </div>

            <div className="card form-grid">
              <div>
                <h3 style={{ margin: 0, fontSize: 16, display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <KeyRound size={15} style={{ color: "var(--accent)" }} />
                  <span>Admin-Passwort ändern</span>
                </h3>
                <p className="hint" style={{ margin: "4px 0 0" }}>
                  Für den Admin-Zugang gibt es nur dieses eine Passwort (kein Benutzername).
                </p>
              </div>

              {adminPwEnvManaged ? (
                <p className="hint" style={{ margin: 0 }}>
                  Wird aktuell über die Umgebungsvariable <code>ADMIN_PASSWORD</code> vorgegeben.
                </p>
              ) : (
                <form onSubmit={saveAdminPassword} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div className="form-two-col">
                    <label>
                      Aktuelles Admin-Passwort
                      <input
                        type="password"
                        value={currentAdminPw}
                        onChange={(e) => setCurrentAdminPw(e.target.value)}
                        autoComplete="current-password"
                        required
                      />
                    </label>
                    <label>
                      Neues Admin-Passwort (mind. 8 Zeichen)
                      <input
                        type="password"
                        value={newAdminPw}
                        onChange={(e) => setNewAdminPw(e.target.value)}
                        autoComplete="new-password"
                        minLength={8}
                        required
                      />
                    </label>
                  </div>
                  <label style={{ maxWidth: 380 }}>
                    Neues Admin-Passwort wiederholen
                    <input
                      type="password"
                      value={confirmAdminPw}
                      onChange={(e) => setConfirmAdminPw(e.target.value)}
                      autoComplete="new-password"
                      minLength={8}
                      required
                    />
                  </label>
                  {adminPwErr && <div className="error">{adminPwErr}</div>}
                  {adminPwMsg && (
                    <div className="success-msg">
                      <Check size={14} />
                      <span>{adminPwMsg}</span>
                    </div>
                  )}
                  <div>
                    <button
                      type="submit"
                      className="primary"
                      disabled={adminPwBusy || !currentAdminPw || newAdminPw.length < 8}
                    >
                      <KeyRound size={14} />
                      <span>{adminPwBusy ? "Speichere…" : "Admin-Passwort ändern"}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {tab === "appearance" && (
          <div className="section page-enter">
            <div className="card form-grid wide" style={{ gap: 22 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13.5, fontWeight: 500, color: "var(--text-dim)" }}>
                  {t("presetsLabel")} — Live-Vorschau auf movpot &amp; Management
                </span>
                <button type="button" onClick={resetThemeToDefault}>
                  <RotateCcw size={14} />
                  <span>{t("resetDefault")}</span>
                </button>
              </div>

              <div className="preset-grid">
                {THEME_PRESETS.map((preset) => {
                  const isActive = settings.themePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`preset-card${isActive ? " active" : ""}`}
                      onClick={() => applyPreset(preset)}
                    >
                      <div className="preset-swatches">
                        <span className="preset-swatch" style={{ background: preset.bgColor }} />
                        <span className="preset-swatch" style={{ background: preset.surfaceColor }} />
                        <span className="preset-swatch" style={{ background: preset.accentColor }} />
                        {isActive && (
                          <span className="preset-check">
                            <Check size={14} />
                          </span>
                        )}
                      </div>
                      <span className="preset-name">{preset.name}</span>
                      <span className="preset-desc">{preset.description}</span>
                    </button>
                  );
                })}
              </div>

              <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: 18 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 500,
                    color: "var(--text-dim)",
                    marginBottom: 12,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <SlidersHorizontal size={14} />
                  <span>{t("fineTuning")}</span>
                </div>
                <div className="color-grid">
                  <label>
                    Akzentfarbe
                    <div className="color-field">
                      <input
                        type="color"
                        value={settings.accentColor}
                        onChange={(e) => updateField("accentColor", e.target.value, true)}
                      />
                      <input
                        type="text"
                        value={settings.accentColor}
                        onChange={(e) => updateField("accentColor", e.target.value, true)}
                        maxLength={7}
                      />
                    </div>
                  </label>
                  <label>
                    Hintergrund
                    <div className="color-field">
                      <input
                        type="color"
                        value={settings.bgColor}
                        onChange={(e) => updateField("bgColor", e.target.value, true)}
                      />
                      <input
                        type="text"
                        value={settings.bgColor}
                        onChange={(e) => updateField("bgColor", e.target.value, true)}
                        maxLength={7}
                      />
                    </div>
                  </label>
                  <label>
                    Karten &amp; Flächen
                    <div className="color-field">
                      <input
                        type="color"
                        value={settings.surfaceColor}
                        onChange={(e) => updateField("surfaceColor", e.target.value, true)}
                      />
                      <input
                        type="text"
                        value={settings.surfaceColor}
                        onChange={(e) => updateField("surfaceColor", e.target.value, true)}
                        maxLength={7}
                      />
                    </div>
                  </label>
                  <label>
                    Ecken-Rundung ({settings.borderRadius}px)
                    <input
                      type="range"
                      min={0}
                      max={20}
                      step={1}
                      value={settings.borderRadius}
                      onChange={(e) => updateField("borderRadius", Number(e.target.value), true)}
                      style={{ marginTop: 8 }}
                    />
                  </label>
                </div>
              </div>

              <div style={{ borderTop: "1px solid var(--border-soft)", paddingTop: 18 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                    marginBottom: 12,
                  }}
                >
                  <button type="button" className="ghost" onClick={() => setShowCss((v) => !v)} style={{ paddingLeft: 0 }}>
                    <Code2 size={15} style={{ color: "var(--accent)" }} />
                    <span>
                      {t("customCssTitle")} {showCss ? "ausblenden" : "anzeigen / bearbeiten"}
                    </span>
                  </button>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <button type="button" onClick={() => cssFileInputRef.current?.click()}>
                      <Upload size={14} />
                      <span>.css Datei hochladen</span>
                    </button>
                    {settings.customCss.trim() && (
                      <>
                        <button type="button" onClick={handleCssFileDownload}>
                          <Download size={14} />
                          <span>.css herunterladen</span>
                        </button>
                        <button
                          type="button"
                          className="danger"
                          onClick={() => {
                            updateField("customCss", "");
                            setCssMsg(null);
                          }}
                        >
                          <Trash2 size={14} />
                          <span>Leeren</span>
                        </button>
                      </>
                    )}
                    <input
                      ref={cssFileInputRef}
                      type="file"
                      accept=".css,text/css"
                      onChange={handleCssFileUpload}
                      style={{ display: "none" }}
                    />
                  </div>
                </div>

                {cssMsg && (
                  <div className="success-msg" style={{ marginBottom: 10 }}>
                    <Check size={14} />
                    <span>{cssMsg}</span>
                  </div>
                )}

                {showCss && (
                  <>
                    <div className="snippet-bar" style={{ marginBottom: 10 }}>
                      {CSS_SNIPPETS.map((snippet) => (
                        <button key={snippet.id} type="button" onClick={() => appendSnippet(snippet.code)}>
                          + {snippet.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      className="code-editor"
                      value={settings.customCss}
                      onChange={(e) => updateField("customCss", e.target.value)}
                      spellCheck={false}
                      placeholder={
                        "/* Eigenes CSS — wirkt sofort auf movpot & Management */\n:root {\n  --accent: #7c9bff;\n}\n"
                      }
                    />
                    <div className="var-hints" style={{ marginTop: 8 }}>
                      <span>CSS-Variablen:</span>
                      <code>--bg</code>
                      <code>--bg-elevated</code>
                      <code>--surface</code>
                      <code>--accent</code>
                      <code>--radius</code>
                      <code>--visible-cards</code>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "media" && (
          <div className="section page-enter">
            <div className="card form-grid" style={{ gap: 20 }}>
              <div className="form-two-col">
                <div>
                  <label>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <SlidersHorizontal size={14} style={{ color: "var(--accent)" }} />
                      <span>Standard-Streaming-Qualität</span>
                    </span>
                    <select
                      value={settings.defaultQuality ?? "original"}
                      onChange={(e) => updateField("defaultQuality", e.target.value as Settings["defaultQuality"])}
                    >
                      <option value="original">Automatisch (Optimale Original-Qualität)</option>
                      <option value="1080p">Max. 1080p Full HD</option>
                      <option value="720p">Max. 720p HD</option>
                      <option value="480p">Max. 480p Datensparmodus</option>
                      <option value="360p">Max. 360p Niedrig</option>
                    </select>
                  </label>
                  <p className="hint" style={{ margin: "6px 0 0" }}>
                    Gilt automatisch für alle Zuschauer — im Player wird nur noch die Geschwindigkeit gewählt.
                  </p>
                </div>

                <div>
                  <label>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <Cpu size={14} style={{ color: "var(--accent)" }} />
                      <span>GPU Hardware-Transcoding</span>
                    </span>
                    <select
                      value={settings.hwAccel ?? "auto"}
                      onChange={(e) => updateField("hwAccel", e.target.value as Settings["hwAccel"])}
                    >
                      <option value="auto">Automatisch (beste verfügbare GPU, sonst CPU)</option>
                      <option value="nvenc">NVIDIA NVENC (h264_nvenc)</option>
                      <option value="vaapi">Intel / AMD VA-API (Linux /dev/dri)</option>
                      <option value="qsv">Intel Quick Sync (QSV)</option>
                      <option value="videotoolbox">Apple VideoToolbox (macOS)</option>
                      <option value="none">Nur CPU (libx264 ultrafast)</option>
                    </select>
                  </label>
                  <div className="hw-pill-row">
                    {detectedHw.length > 0 ? (
                      detectedHw.map((hw) => (
                        <span key={hw} className="hw-pill">
                          Erkannt: {hw.toUpperCase()}
                        </span>
                      ))
                    ) : (
                      <span className="hint" style={{ margin: 0 }}>
                        Keine GPU-Encoder erkannt — CPU-Transcoding aktiv.
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <label className="toggle-card">
                <div>
                  <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text)" }}>
                    <Sparkles size={14} style={{ color: "var(--accent)" }} />
                    <span>Metadaten &amp; Cover beim Scannen automatisch laden</span>
                  </strong>
                  <div className="hint" style={{ margin: "3px 0 0" }}>
                    Lädt automatisch Titel, Cover, Beschreibung, Jahr &amp; Bewertung über kostenlose Dienste (TVmaze &amp;
                    iTunes) — für lokale Heimvideos wird automatisch ein Frame-Vorschaubild extrahiert.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoMetadata ?? true}
                  onChange={(e) => updateField("autoMetadata", e.target.checked)}
                />
              </label>

              <div className="form-two-col">
                <label>
                  TMDB API-Key (optional) {settings.tmdbApiKeySet ? "— gesetzt" : ""}
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      type="password"
                      value={tmdbApiKey}
                      onChange={(e) => setTmdbApiKey(e.target.value)}
                      placeholder={settings.tmdbApiKeySet ? "Leer lassen, um Key zu behalten" : "Optionaler TMDB v3 API-Key"}
                      autoComplete="off"
                    />
                    {settings.tmdbApiKeySet && (
                      <button type="button" className="danger" aria-label="Remove" title="Remove" onClick={clearTmdbKey}>
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </label>

                <label>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Webhook size={14} style={{ color: "var(--accent)" }} />
                    <span>Webhook-URL (Home Assistant, Discord, n8n)</span>
                  </span>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://…"
                  />
                </label>
              </div>
              <p className="hint" style={{ margin: 0 }}>
                Sendet kompakte JSON-Events (<code>library.scan</code>, <code>playback.start</code>) non-blocking an
                deine Automationen.
              </p>
            </div>
          </div>
        )}

        {tab === "modules" && (
          <div className="section page-enter" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            {MODULE_GROUPS.map((group) => {
              const mods = { ...DEFAULT_MODULES, ...(settings.enabledModules ?? {}) };
              return (
                <div key={group.title} className="card form-grid">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <div>
                      <h3 style={{ margin: 0, fontSize: 16 }}>{group.title}</h3>
                      <p className="hint" style={{ margin: "4px 0 0" }}>
                        {group.desc}
                      </p>
                    </div>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 12 }}>
                    {group.items.map((item) => {
                      const active = mods[item.key] !== false;
                      return (
                        <label
                          key={item.key}
                          style={{
                            display: "flex",
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 14,
                            padding: "13px 15px",
                            borderRadius: "var(--radius)",
                            background: "rgba(255,255,255,0.03)",
                            border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 34%, transparent)" : "rgba(255,255,255,0.08)"}`,
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 14, color: active ? "var(--text)" : "var(--text-dim)" }}>
                              {item.label}
                            </div>
                            <div style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 2, lineHeight: 1.35 }}>
                              {item.desc}
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={(e) =>
                              updateField("enabledModules", {
                                ...mods,
                                [item.key]: e.target.checked,
                              })
                            }
                            style={{ width: 18, height: 18, accentColor: "var(--accent)", flexShrink: 0 }}
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                onClick={() => updateField("enabledModules", { ...DEFAULT_MODULES })}
              >
                <RotateCcw size={14} />
                <span>Alle Module aktivieren</span>
              </button>
            </div>
          </div>
        )}

        {tab === "backup" && (
          <div className="section page-enter">
            <div className="card form-grid">
              <p className="hint" style={{ margin: 0 }}>
                Komplettes Konfigurations-Backup als <strong>.mvpt</strong>-Datei: enthält Name, Sprache, komplettes
                Design &amp; eigenes CSS, Transcoding/Auto-Load-Einstellungen, Bibliotheken, Sender, Playlists,
                Filmreihen und eingebundene YouTube-Links. Passwörter, PINs und MCP-Tokens werden nie exportiert. API-Keys (TMDB, Webhook) nur, wenn du unten das Häkchen setzt.
                Die Mediathek braucht keinen Key.
              </p>
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14 }}>
                <input type="checkbox" checked={exportKeys} onChange={(e) => setExportKeys(e.target.checked)} />
                <span>API-Keys mit exportieren (z. B. TMDB für Cover &amp; Infos) – Datei dann nur an Vertraute weitergeben</span>
              </label>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <button type="button" className="primary" onClick={handleExport} disabled={exportBusy}>
                  <Download size={15} />
                  <span>{exportBusy ? "Exportiere…" : "Als .mvpt exportieren"}</span>
                </button>
                <button type="button" onClick={() => fileInputRef.current?.click()} disabled={importBusy}>
                  <Upload size={15} />
                  <span>{importBusy ? "Importiere…" : ".mvpt importieren"}</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mvpt,.json,application/json"
                  onChange={handleImportFile}
                  style={{ display: "none" }}
                />
              </div>
              <label>
                Import-Modus
                <select value={importMode} onChange={(e) => setImportMode(e.target.value as "merge" | "replace")}>
                  <option value="merge">Zusammenführen (bestehende Einträge behalten &amp; ergänzen)</option>
                  <option value="replace">Bestehende Sender &amp; Playlists ersetzen</option>
                </select>
              </label>
              {configErr && <div className="error">{configErr}</div>}
              {configMsg && (
                <div className="success-msg">
                  <Check size={14} />
                  <span>{configMsg}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
