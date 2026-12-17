import { Pause, Play } from "lucide-react";
import Skip10Icon from "./Skip10Icon";

/** Compact transport controls (-10s, play/pause, +10s) for the bottom centre of the player HUD. */
export default function PlayerCenterControls({
  playing,
  onToggle,
  onSkip,
}: {
  playing: boolean;
  onToggle: () => void;
  onSkip: (deltaSec: number) => void;
}) {
  return (
    <div className="cinema-transport" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="cinema-icon-btn" onClick={() => onSkip(-10)} title="-10s" aria-label="10 Sekunden zurück">
        <Skip10Icon dir="back" size={22} />
      </button>
      <button
        type="button"
        className="cinema-icon-btn cinema-transport-play"
        onClick={onToggle}
        title={playing ? "Pause" : "Abspielen"}
        aria-label={playing ? "Pause" : "Abspielen"}
      >
        {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" style={{ marginLeft: 2 }} />}
      </button>
      <button type="button" className="cinema-icon-btn" onClick={() => onSkip(10)} title="+10s" aria-label="10 Sekunden vor">
        <Skip10Icon dir="forward" size={22} />
      </button>
    </div>
  );
}
