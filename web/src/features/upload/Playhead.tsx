import { FurElise } from './FurElise'

/**
 * A playback cursor that sweeps across the opening of "Für Elise", lighting each
 * note as it reaches it. Purely decorative. Its timing lives in styles.css.
 */
export function Playhead() {
  return (
    <div className="music pointer-events-none" aria-hidden="true">
      <FurElise />
      <div className="playhead-track">
        <div className="playhead" />
      </div>
    </div>
  )
}
