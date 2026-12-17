import { ArrowLeft, ArrowRight, Clapperboard, Eye, EyeOff, Globe, Loader2, Lock, Settings } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  api,
  clearToken,
  Profile,
  setFamilyToken,
  setToken,
  Settings as AppSettings,
} from "../api/client";
import { getProfileAvatarStyle, ProfileAvatarContent } from "../components/ProfileAvatar";
import { LangCode, LANGUAGES, useI18n } from "../i18n";

/**
 * Entry screen:
 * 1) First run (no admin password set yet) -> direct link to /admin setup.
 * 2) Family-PIN required & device not yet unlocked -> single Family-PIN prompt (remembered once per device).
 * 3) Unlocked -> instant Netflix-style Profile Picker ("Wer schaut?"), 1-click entry.
 *
 * No username/password login and no self-registration.
 */
export default function LoginPage({ settings }: { settings: AppSettings }) {
  const { lang, setLang } = useI18n();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [familyPinRequired, setFamilyPinRequired] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);

  const [familyPin, setFamilyPin] = useState("");
  const [showPin, setShowPin] = useState(false);

  const [pinProfile, setPinProfile] = useState<Profile | null>(null);
  const [profilePin, setProfilePin] = useState("");

  const [busyId, setBusyId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.familyStatus();
      setNeedsSetup(res.needsSetup);
      setFamilyPinRequired(res.familyPinRequired);
      setUnlocked(res.unlocked);
      setProfiles(res.profiles);
    } catch {
      setError("Verbindung zum Server fehlgeschlagen.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function onFamilyUnlock(e: FormEvent) {
    e.preventDefault();
    if (!familyPin.trim() || busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.familyUnlock(familyPin.trim());
      if (res.familyToken) setFamilyToken(res.familyToken);
      setProfiles(res.profiles);
      setUnlocked(true);
      setFamilyPin("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falscher Family-PIN.");
    } finally {
      setBusy(false);
    }
  }

  async function enterProfile(profile: Profile, optionalPin?: string) {
    setError(null);
    setBusyId(profile.id);
    try {
      const res = await api.selectProfile(profile.id, optionalPin);
      setToken(res.token);
      navigate("/", { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Profil konnte nicht geöffnet werden.";
      setError(msg);
      if (msg.toLowerCase().includes("family-pin")) {
        setFamilyToken(null);
        setUnlocked(false);
        setPinProfile(null);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function onProfilePinSubmit(e: FormEvent) {
    e.preventDefault();
    if (!pinProfile || busyId) return;
    await enterProfile(pinProfile, profilePin);
  }

  async function lockDevice() {
    clearToken();
    setFamilyToken(null);
    await api.familyLock().catch(() => {});
    setUnlocked(false);
    setProfiles([]);
    setPinProfile(null);
    setFamilyPin("");
    setError(null);
  }

  return (
    <div className="entry-shell page-enter">
      <header className="entry-topbar">
        <div className="entry-brand">
          <Clapperboard size={20} style={{ color: "var(--accent)" }} />
          <span>{settings.siteName}</span>
        </div>

        <div className="entry-topbar-right">
          <a href="/admin" className="entry-admin-link">
            <Settings size={14} />
            <span>Admin</span>
          </a>
          <div className="lang-picker" title="Language">
            <Globe size={14} />
            <select aria-label="Language" value={lang} onChange={(e) => setLang(e.target.value as LangCode)}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </header>

      <main className="entry-main">
        {loading ? (
          <div className="entry-loading">
            <Loader2 size={24} className="spin" />
          </div>
        ) : needsSetup ? (
          <div className="entry-pin-card">
            <div className="entry-pin-icon">
              <Clapperboard size={22} />
            </div>
            <h1>Willkommen bei {settings.siteName}</h1>
            <p className="entry-pin-sub">
              Lege zuerst dein Admin-Passwort und optional einen Family-PIN im Admin-Bereich fest.
            </p>
            <a href="/admin" style={{ textDecoration: "none", width: "100%" }}>
              <button className="primary entry-submit-btn" type="button">
                <span>Jetzt einrichten</span>
                <ArrowRight size={16} />
              </button>
            </a>
          </div>
        ) : familyPinRequired && !unlocked ? (
          <div className="entry-pin-card">
            <div className="entry-pin-icon">
              <Lock size={21} />
            </div>
            <h1>Family-PIN</h1>
            <p className="entry-pin-sub">Einmalig für dieses Gerät eingeben, um dein Profil zu wählen.</p>
            <form onSubmit={onFamilyUnlock} className="entry-pin-form">
              <div className="entry-input-wrap">
                <input
                  type={showPin ? "text" : "password"}
                  placeholder="Family-PIN eingeben"
                  value={familyPin}
                  onChange={(e) => setFamilyPin(e.target.value)}
                  autoComplete="current-password"
                  autoFocus
                  required
                />
                <button
                  type="button"
                  className="entry-eye-btn"
                  onClick={() => setShowPin((v) => !v)}
                  aria-label={showPin ? "Verbergen" : "Anzeigen"}
                >
                  {showPin ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {error && <div className="error">{error}</div>}
              <button className="primary entry-submit-btn" type="submit" disabled={busy || !familyPin.trim()}>
                {busy ? <Loader2 size={16} className="spin" /> : null}
                <span>{busy ? "Prüfe…" : "Freischalten"}</span>
                {!busy && <ArrowRight size={16} />}
              </button>
            </form>
          </div>
        ) : pinProfile ? (
          <div className="entry-pin-card">
            <div
              className="profile-tile-avatar entry-selected-avatar"
              style={{ background: getProfileAvatarStyle(pinProfile.name, pinProfile.avatar).bg }}
            >
              <ProfileAvatarContent name={pinProfile.name} avatar={pinProfile.avatar} iconSize={34} />
            </div>
            <h1>{pinProfile.name}</h1>
            <p className="entry-pin-sub">Profil-PIN eingeben.</p>
            <form onSubmit={onProfilePinSubmit} className="entry-pin-form">
              <input
                type="password"
                inputMode="numeric"
                placeholder="Profil-PIN"
                value={profilePin}
                onChange={(e) => setProfilePin(e.target.value.replace(/\D/g, "").slice(0, 8))}
                autoComplete="off"
                autoFocus
                maxLength={8}
                required
              />
              {error && <div className="error">{error}</div>}
              <button className="primary entry-submit-btn" type="submit" disabled={Boolean(busyId) || profilePin.length < 4}>
                {busyId ? <Loader2 size={16} className="spin" /> : null}
                <span>Weiter</span>
                {!busyId && <ArrowRight size={16} />}
              </button>
              <button
                type="button"
                className="ghost entry-back-btn"
                onClick={() => {
                  setPinProfile(null);
                  setProfilePin("");
                  setError(null);
                }}
              >
                <ArrowLeft size={14} />
                <span>Zurück zur Profilauswahl</span>
              </button>
            </form>
          </div>
        ) : (
          <section className="entry-picker">
            <h1>Wer schaut?</h1>
            {profiles.length > 0 ? (
              <div className="profile-grid">
                {profiles.map((p) => {
                  const { bg } = getProfileAvatarStyle(p.name, p.avatar);
                  const isBusy = busyId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="profile-tile"
                      disabled={Boolean(busyId)}
                      onClick={() => {
                        setError(null);
                        if (p.hasPin) {
                          setPinProfile(p);
                          setProfilePin("");
                        } else {
                          void enterProfile(p);
                        }
                      }}
                    >
                      <span className="profile-tile-avatar" style={{ background: bg }}>
                        {isBusy ? (
                          <Loader2 size={32} className="spin" />
                        ) : (
                          <ProfileAvatarContent name={p.name} avatar={p.avatar} iconSize={46} />
                        )}
                      </span>
                      <span className="profile-tile-name">
                        <span>{p.name}</span>
                        {p.hasPin && <Lock size={12} style={{ opacity: 0.65 }} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="entry-empty">
                <p>Noch keine Profile angelegt.</p>
                <a href="/admin/users" style={{ textDecoration: "none" }}>
                  <button type="button" className="primary">
                    <span>Profile im Admin-Bereich anlegen</span>
                    <ArrowRight size={15} />
                  </button>
                </a>
              </div>
            )}

            {error && <div className="error" style={{ marginTop: 18 }}>{error}</div>}

            {familyPinRequired && (
              <button type="button" className="entry-lock-btn" onClick={lockDevice}>
                <Lock size={13} />
                <span>Gerät sperren</span>
              </button>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
