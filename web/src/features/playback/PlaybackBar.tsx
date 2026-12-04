import type { ReactNode } from 'react'
import type { usePlayback } from './usePlayback'

const clock = (seconds: number) =>
  [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map((n) => String(n).padStart(2, '0'))
    .join(':')

interface Props {
  playback: ReturnType<typeof usePlayback>
  /** The page on show, where playing starts if nothing has been played yet. */
  page: number
  /** Shown at the right end of the bar. */
  children?: ReactNode
}

/** The controls above the score, with a line along their lower edge showing the progress. */
export function PlaybackBar({ playback, page, children }: Props) {
  const { playing, loading, position, duration, loop } = playback
  return (
    <div role="group" aria-label="Playback" className="sticky top-16 z-10 rounded-t-2xl bg-panel">
      <div className="flex flex-wrap items-center gap-1 px-2 py-2">
        <Control name="Back to the beginning" disabled={!duration} onClick={playback.restart}>
          <path d="M5 5h2.5v14H5zM19 5v14L9 12z" />
        </Control>
        <Control
          name={playing ? 'Pause' : 'Play'}
          disabled={loading && !playing}
          onClick={() => playback.toggle(page)}
        >
          {playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M7 4v16l13-8z" />}
        </Control>
        <Control name="Loop" pressed={loop} onClick={playback.toggleLoop}>
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            d="M8 18H4V7h14M15 4l3 3-3 3M16 6h4v11H6M9 14l-3 3 3 3"
          />
        </Control>
        <span data-testid="play-time" className="ml-2 text-sm text-muted tabular-nums">
          {clock(position)} / {duration ? clock(duration) : '--:--'}
        </span>
        {loading && <span className="ml-2 text-sm text-muted">Preparing…</span>}
        {children}
      </div>
      <input
        type="range"
        aria-label="Position"
        aria-valuetext={`${clock(position)} of ${clock(duration)}`}
        className="timeline"
        min={0}
        max={duration || 1}
        step={0.01}
        value={position}
        disabled={!duration}
        style={{ '--played': `${duration ? (position / duration) * 100 : 0}%` } as object}
        onChange={(e) => playback.seek(Number(e.target.value))}
      />
      {playback.error && (
        <p role="alert" className="px-4 pt-3 pb-2 text-sm text-rose-300">
          {playback.error}
        </p>
      )}
    </div>
  )
}

function Control(props: {
  name: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={props.name}
      aria-pressed={props.pressed}
      title={props.name}
      disabled={props.disabled}
      onClick={props.onClick}
      className="flex size-11 cursor-pointer items-center justify-center rounded-xl text-white transition hover:bg-white/10 disabled:cursor-default disabled:opacity-40 aria-pressed:bg-accent-deep"
    >
      <svg viewBox="0 0 24 24" className="size-6" fill="currentColor" aria-hidden="true">
        {props.children}
      </svg>
    </button>
  )
}
