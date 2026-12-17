import { createContext, useContext, useEffect, useState } from "react";
import { api, EnabledModules, Settings } from "./api/client";
import { applyTheme, DEFAULT_THEME_VALUES } from "./theme";

export const DEFAULT_MODULES: EnabledModules = {
  movies: true,
  series: true,
  liveTv: true,
  playlists: true,
  youtube: true,
  watchParty: true,
  requests: true,
  surpriseMe: true,
  watchlist: true,
  history: true,
  mediathek: true,
  iptv: true,
  photos: true,
};

const DEFAULT_SETTINGS: Settings = {
  siteName: "movpot",
  accentColor: DEFAULT_THEME_VALUES.accentColor,
  themePreset: DEFAULT_THEME_VALUES.id,
  bgColor: DEFAULT_THEME_VALUES.bgColor,
  surfaceColor: DEFAULT_THEME_VALUES.surfaceColor,
  borderRadius: DEFAULT_THEME_VALUES.borderRadius,
  customCss: "",
  language: "de",
  defaultQuality: "original",
  enabledModules: { ...DEFAULT_MODULES },
  allowRegistration: true,
};

export const SettingsContext = createContext<Settings>(DEFAULT_SETTINGS);

const WATCH_PARTY_KEY = "movpot_watchparty";

/** Watch Party ist pro Gerät/Profil standardmäßig aus und wird in „Mein Bereich → Einstellungen“ aktiviert. */
export function isWatchPartyPreferred(): boolean {
  try {
    return localStorage.getItem(WATCH_PARTY_KEY) === "1";
  } catch {
    return false;
  }
}

export function setWatchPartyPreferred(on: boolean) {
  try {
    localStorage.setItem(WATCH_PARTY_KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event("movpot:prefs"));
}

export function useEnabledModules(): EnabledModules {
  const settings = useContext(SettingsContext);
  const [partyOn, setPartyOn] = useState(isWatchPartyPreferred);
  useEffect(() => {
    const sync = () => setPartyOn(isWatchPartyPreferred());
    window.addEventListener("movpot:prefs", sync);
    return () => window.removeEventListener("movpot:prefs", sync);
  }, []);
  const mods = { ...DEFAULT_MODULES, ...(settings.enabledModules ?? {}) };
  return { ...mods, watchParty: mods.watchParty && partyOn };
}

export function useSettings(): Settings {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);

  useEffect(() => {
    api
      .settings()
      .then((res) =>
        setSettings({
          ...DEFAULT_SETTINGS,
          ...res,
          enabledModules: { ...DEFAULT_MODULES, ...(res.enabledModules ?? {}) },
        }),
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    document.title = settings.siteName;
    applyTheme(settings);
  }, [settings]);

  return settings;
}
