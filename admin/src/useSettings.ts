import { useEffect, useState } from "react";
import { api, EnabledModules, Settings } from "./api/client";
import { applyTheme } from "./theme";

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

export const DEFAULT_SETTINGS: Settings = {
  siteName: "movpot",
  accentColor: "#7c9bff",
  themePreset: "cinema",
  bgColor: "#000000",
  surfaceColor: "#16161d",
  borderRadius: 10,
  customCss: "",
  language: "de",
  defaultQuality: "original",
  enabledModules: { ...DEFAULT_MODULES },
  allowRegistration: true,
};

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
    document.title = `${settings.siteName} — Management`;
    applyTheme(settings);
  }, [settings]);

  return settings;
}
