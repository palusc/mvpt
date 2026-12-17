import { Pause, Play } from "lucide-react";
import Skip10Icon from "./Skip10Icon";

/**
 * Big centred transport controls (-10s, play/pause, +10s) shown with the HUD.
 * Shared by the normal player and the Watch Party player so both look identical.
 */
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
    <div className="cinema-center-controls" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="cinema-center-btn" onClick={() => onSkip(-10)} title="-10s" aria-label="10 Sekunden zurück">
        <Skip10Icon dir="back" size={34} />
      </button>
      <button
        type="button"
        className="cinema-center-btn cinema-center-play"
        onClick={onToggle}
        title={playing ? "Pause" : "Abspielen"}
        aria-label={playing ? "Pause" : "Abspielen"}
      >
        {playing ? <Pause size={38} fill="currentColor" /> : <Play size={38} fill="currentColor" />}
      </button>
      <button type="button" className="cinema-center-btn" onClick={() => onSkip(10)} title="+10s" aria-label="10 Sekunden vor">
        <Skip10Icon dir="forward" size={34} />
      </button>
    </div>
  );
}
