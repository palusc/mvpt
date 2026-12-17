import {
  Clapperboard,
  Compass,
  Crown,
  Film,
  Flame,
  Gamepad2,
  Headphones,
  Rocket,
  Sparkles,
  Star,
  Tv,
  type LucideIcon,
} from "lucide-react";

export interface ProfileIconOption {
  id: string;
  label: string;
  bg: string;
  Icon?: LucideIcon;
}

export const PROFILE_ICONS: ProfileIconOption[] = [
  { id: "initial", label: "Buchstabe", bg: "" },
  { id: "clapper", label: "Kino", bg: "linear-gradient(135deg, #6366f1, #312e81)", Icon: Clapperboard },
  { id: "film", label: "Film", bg: "linear-gradient(135deg, #ef4444, #7f1d1d)", Icon: Film },
  { id: "tv", label: "TV", bg: "linear-gradient(135deg, #06b6d4, #164e63)", Icon: Tv },
  { id: "gamepad", label: "Gaming", bg: "linear-gradient(135deg, #8b5cf6, #4c1d95)", Icon: Gamepad2 },
  { id: "headphones", label: "Musik", bg: "linear-gradient(135deg, #10b981, #064e3b)", Icon: Headphones },
  { id: "rocket", label: "Sci-Fi", bg: "linear-gradient(135deg, #f97316, #7c2d12)", Icon: Rocket },
  { id: "star", label: "Star", bg: "linear-gradient(135deg, #f59e0b, #78350f)", Icon: Star },
  { id: "flame", label: "Action", bg: "linear-gradient(135deg, #f43f5e, #881337)", Icon: Flame },
  { id: "sparkles", label: "Magic", bg: "linear-gradient(135deg, #d946ef, #701a75)", Icon: Sparkles },
  { id: "crown", label: "VIP", bg: "linear-gradient(135deg, #eab308, #713f12)", Icon: Crown },
  { id: "compass", label: "Abenteuer", bg: "linear-gradient(135deg, #14b8a6, #134e4a)", Icon: Compass },
];

export function fallbackAvatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return `hsl(${hash % 360} 55% 38%)`;
}

export function getProfileAvatarStyle(name: string, avatar?: string | null): {
  bg: string;
  Icon?: LucideIcon;
} {
  const match = avatar ? PROFILE_ICONS.find((i) => i.id === avatar) : undefined;
  if (match && match.Icon) {
    return { bg: match.bg, Icon: match.Icon };
  }
  return { bg: fallbackAvatarColor(name || "P") };
}

export function ProfileAvatarContent({
  name,
  avatar,
  iconSize = 24,
}: {
  name: string;
  avatar?: string | null;
  iconSize?: number;
}) {
  const { Icon } = getProfileAvatarStyle(name, avatar);
  if (Icon) return <Icon size={iconSize} strokeWidth={2} />;
  return <>{(name || "P").slice(0, 1).toUpperCase()}</>;
}

export function AvatarPicker({
  name,
  value,
  onChange,
  compact = false,
}: {
  name: string;
  value: string | null;
  onChange: (next: string | null) => void;
  compact?: boolean;
}) {
  const activeId = value || "initial";
  return (
    <div className={compact ? "avatar-picker compact" : "avatar-picker"} role="radiogroup" aria-label="Profil-Icon">
      {PROFILE_ICONS.map((opt) => {
        const selected = activeId === opt.id;
        const bg = opt.bg || fallbackAvatarColor(name || "P");
        const Icon = opt.Icon;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={selected}
            title={opt.label}
            className={selected ? "avatar-opt active" : "avatar-opt"}
            style={{ background: bg }}
            onClick={() => onChange(opt.id === "initial" ? null : opt.id)}
          >
            {Icon ? <Icon size={compact ? 17 : 20} strokeWidth={2} /> : (name || "P").slice(0, 1).toUpperCase()}
          </button>
        );
      })}
    </div>
  );
}
