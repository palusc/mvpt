// keep in sync with frontend/src/theme.ts (CSS_SNIPPETS is admin-only)
export interface ThemeValues {
  themePreset?: string;
  accentColor: string;
  bgColor?: string;
  surfaceColor?: string;
  borderRadius?: number;
  customCss?: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  bgColor: string;
  surfaceColor: string;
  accentColor: string;
  borderRadius: number;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "cinema",
    name: "Cinema Dark",
    description: "Leichtes Grau mit kühlem Blau",
    bgColor: "#000000",
    surfaceColor: "#16161d",
    accentColor: "#7c9bff",
    borderRadius: 10,
  },
  {
    id: "midnight",
    name: "Midnight Slate",
    description: "Dunkles Nachtblau & klarer Kontrast",
    bgColor: "#0b0f17",
    surfaceColor: "#141b29",
    accentColor: "#60a5fa",
    borderRadius: 10,
  },
  {
    id: "obsidian",
    name: "Obsidian Amber",
    description: "Warmes Graphit mit Gold-Akzent",
    bgColor: "#0b0a09",
    surfaceColor: "#181614",
    accentColor: "#f59e0b",
    borderRadius: 8,
  },
  {
    id: "emerald",
    name: "Emerald Night",
    description: "Tiefes Schiefergrün & Smaragd",
    bgColor: "#070d0b",
    surfaceColor: "#111d18",
    accentColor: "#34d399",
    borderRadius: 10,
  },
  {
    id: "crimson",
    name: "Crimson Kino",
    description: "Kino-Atmosphäre mit Rot-Akzent",
    bgColor: "#0a0709",
    surfaceColor: "#1a1216",
    accentColor: "#f43f5e",
    borderRadius: 6,
  },
  {
    id: "minimal",
    name: "Mono Scharf",
    description: "Reduziert, neutral, kantig",
    bgColor: "#09090b",
    surfaceColor: "#18181b",
    accentColor: "#e4e4e7",
    borderRadius: 4,
  },
];

export interface CssSnippet {
  id: string;
  label: string;
  code: string;
}

export const CSS_SNIPPETS: CssSnippet[] = [
  {
    id: "round-cards",
    label: "Runde Karten",
    code: "/* Stärker abgerundete Poster-Karten */\n.card {\n  border-radius: 12px;\n}\n",
  },
  {
    id: "compact-rows",
    label: "Mehr Karten pro Reihe",
    code: "/* Mehr Karten gleichzeitig in horizontalen Reihen */\n:root {\n  --visible-cards: 5.5;\n}\n",
  },
  {
    id: "accent-buttons",
    label: "Farbige Hauptbuttons",
    code: "/* Primär-Buttons in der Akzentfarbe statt Weiß */\nbutton.primary {\n  background: var(--accent);\n  color: #09090b;\n}\n",
  },
  {
    id: "larger-font",
    label: "Größere Schrift (TV)",
    code: "/* Bessere Lesbarkeit auf großen Bildschirmen */\nbody {\n  font-size: 16.5px;\n}\n",
  },
];

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

function adjustHex(hex: string, delta: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  return toHex(rgb[0] + delta, rgb[1] + delta, rgb[2] + delta);
}

const STYLE_ELEMENT_ID = "movpot-custom-css";

export function applyTheme(theme: ThemeValues) {
  const root = document.documentElement;
  const bg = parseHex(theme.bgColor ?? "") ? theme.bgColor! : "#000000";
  const elevated = parseHex(theme.surfaceColor ?? "") ? theme.surfaceColor! : "#16161d";
  const accent = parseHex(theme.accentColor ?? "") ? theme.accentColor : "#7c9bff";
  const radius =
    typeof theme.borderRadius === "number" && Number.isFinite(theme.borderRadius)
      ? Math.max(0, Math.min(24, Math.round(theme.borderRadius)))
      : 10;

  const surface = adjustHex(elevated, 8);
  const surfaceHover = adjustHex(elevated, 18);
  const accentRgb = parseHex(accent) ?? [124, 155, 255];
  const accentStrong = adjustHex(accent, 24);
  const accentSoft = `rgba(${accentRgb[0]}, ${accentRgb[1]}, ${accentRgb[2]}, 0.35)`;

  root.style.setProperty("--bg", bg);
  root.style.setProperty("--bg-elevated", elevated);
  root.style.setProperty("--surface", surface);
  root.style.setProperty("--surface-hover", surfaceHover);
  root.style.setProperty("--accent", accent);
  root.style.setProperty("--accent-strong", accentStrong);
  root.style.setProperty("--accent-soft", accentSoft);
  root.style.setProperty("--radius", `${radius}px`);

  const css = (theme.customCss ?? "").trim();
  let styleEl = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (css) {
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = STYLE_ELEMENT_ID;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = css;
  } else if (styleEl) {
    styleEl.remove();
  }
}
