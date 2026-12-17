import { ArrowLeft, Clapperboard, Globe } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, setToken } from "../api/client";
import { LangCode, LANGUAGES, useI18n } from "../i18n";

export default function LoginPage() {
  const { lang, setLang } = useI18n();
  const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [familyPassword, setFamilyPassword] = useState("");
  const [firstProfileName, setFirstProfileName] = useState("");
  const [siteName, setSiteName] = useState("movpot");
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    api
      .setupStatus()
      .then((res) => setNeedsSetup(res.needsSetup))
      .catch(() => setNeedsSetup(false));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (needsSetup) {
      if (password.length < 8) {
        setError("Admin-Passwort muss mindestens 8 Zeichen haben.");
        return;
      }
      if (familyPassword.trim() && familyPassword.trim().length < 4) {
        setError("Family-PIN muss mindestens 4 Zeichen haben.");
        return;
      }
      setBusy(true);
      try {
        const res = await api.register({
          password,
          ...(familyPassword.trim() ? { familyPassword: familyPassword.trim() } : {}),
          ...(siteName.trim() ? { siteName: siteName.trim() } : {}),
          ...(firstProfileName.trim() ? { firstProfileName: firstProfileName.trim() } : {}),
        });
        setToken(res.token);
        navigate("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Einrichtung fehlgeschlagen");
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      const res = await api.login(password);
      if (!res.user.isAdmin) {
        setError("Kein Admin-Zugriff.");
        return;
      }
      setToken(res.token);
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falsches Admin-Passwort");
    } finally {
      setBusy(false);
    }
  }

  const inputType = showPasswords ? "text" : "password";

  return (
    <div className="auth-shell page-enter">
      <div style={{ position: "fixed", top: 20, right: 24 }}>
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

      <div className="auth-card" style={{ maxWidth: needsSetup ? 440 : 380 }}>
        <h2>
          <Clapperboard size={20} style={{ color: "var(--accent)" }} />
          <span>{needsSetup ? "movpot einrichten" : "movpot Admin"}</span>
        </h2>

        {needsSetup ? (
          <p className="hint" style={{ marginTop: -8, marginBottom: 18, textAlign: "center" }}>
            Lege dein Admin-Passwort und optional einen Family-PIN für die Profilauswahl fest.
          </p>
        ) : (
          <p className="hint" style={{ marginTop: -8, marginBottom: 18, textAlign: "center" }}>
            Nur Admin-Passwort — kein Benutzername nötig.
          </p>
        )}

        <form onSubmit={onSubmit}>
          {needsSetup && (
            <label>
              Name deines Heimkinos
              <input
                placeholder="Name eingeben"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                maxLength={60}
              />
            </label>
          )}

          <label>
            Admin-Passwort
            <input
              placeholder={needsSetup ? "Mindestens 8 Zeichen" : "Admin-Passwort eingeben"}
              type={inputType}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={needsSetup ? "new-password" : "current-password"}
              minLength={needsSetup ? 8 : 1}
              autoFocus
              required
            />
          </label>

          {needsSetup && (
            <>
              <label>
                Family-PIN / Family-Passwort (optional)
                <input
                  placeholder="Mind. 4 Zeichen (einmalig pro Gerät)"
                  type={inputType}
                  value={familyPassword}
                  onChange={(e) => setFamilyPassword(e.target.value)}
                  autoComplete="new-password"
                />
              </label>
              <label>
                Erstes Profil (optional)
                <input
                  placeholder="z.B. Paul"
                  value={firstProfileName}
                  onChange={(e) => setFirstProfileName(e.target.value)}
                  maxLength={32}
                />
              </label>
            </>
          )}

          <label className="toggle-row" style={{ flexDirection: "row", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={showPasswords}
              onChange={(e) => setShowPasswords(e.target.checked)}
              style={{ width: "auto", margin: 0 }}
            />
            Passwort anzeigen
          </label>

          {error && <div className="error">{error}</div>}

          <button className="primary" type="submit" disabled={busy || needsSetup === null}>
            {needsSetup ? (busy ? "Richte ein…" : "Speichern & loslegen") : busy ? "Prüfe…" : "Anmelden"}
          </button>
        </form>

        <p style={{ marginTop: 18, marginBottom: 0, fontSize: 13, textAlign: "center" }}>
          <a
            href="/"
            style={{
              color: "var(--text-dim)",
              textDecoration: "none",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <ArrowLeft size={14} />
            <span>Zurück zu movpot</span>
          </a>
        </p>
      </div>
    </div>
  );
}
