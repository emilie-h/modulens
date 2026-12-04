const LIMIT = 24 // two octaves either way

interface Props {
  semitones: number
  /** The key the score is in after transposing. */
  keyName: string
  onChange: (semitones: number) => void
}

/** Moves the score up or down a semitone at a time. Sits beside the playback buttons. */
export function TransposeControl({ semitones, keyName, onChange }: Props) {
  const button = (delta: number, symbol: string, name: string) => (
    <button
      type="button"
      aria-label={`${name} semitones`}
      title={`${name} by a semitone`}
      disabled={Math.abs(semitones + delta) > LIMIT}
      onClick={() => onChange(semitones + delta)}
      className="size-9 cursor-pointer text-xl leading-none transition hover:bg-white/10 disabled:cursor-default disabled:opacity-40"
    >
      {symbol}
    </button>
  )
  return (
    <div role="group" aria-label="Transpose" className="ml-auto flex items-center gap-2 text-sm">
      <span className="text-muted">Transpose</span>
      <div className="flex items-center overflow-hidden rounded-lg border border-edge">
        {button(-1, '−', 'Lower')}
        <output data-testid="semitones" className="w-9 text-center font-semibold tabular-nums">
          {semitones > 0 ? `+${semitones}` : semitones}
        </output>
        {button(1, '+', 'Raise')}
      </div>
      <strong data-testid="new-key" className="min-w-20 font-medium">
        {keyName}
      </strong>
    </div>
  )
}
