import { useMemo, useState, type ReactNode } from 'react'
import { keyName, keySignature } from '../../core/keys'
import type { ScoreDocument } from '../../core/document'
import {
  addOctaves,
  intervalForKeys,
  intervalForSemitones,
  transposeKey,
  type Direction,
} from '../../core/transpose/interval'
import { ScorePreview } from './ScorePreview'

const TARGET_KEYS = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, -7]

export function Workspace({ score, onClose }: { score: ScoreDocument; onClose: () => void }) {
  const { info } = score
  const [method, setMethod] = useState<'key' | 'semitones'>('key')
  const [targetKey, setTargetKey] = useState(info.fifths)
  const [direction, setDirection] = useState<Direction>('up')
  const [semitones, setSemitones] = useState(0)
  const [octaves, setOctaves] = useState(0)
  const [view, setView] = useState<'original' | 'transposed'>('transposed')

  const interval = addOctaves(
    method === 'key'
      ? intervalForKeys(info.fifths, targetKey, direction)
      : intervalForSemitones(semitones, info.fifths),
    octaves,
  )
  const { steps, semitones: distance } = interval

  const result = useMemo(() => {
    try {
      return score.transpose({ steps, semitones: distance })
    } catch {
      return null
    }
  }, [score, steps, distance])

  const unchanged = steps === 0 && distance === 0
  const newKey = transposeKey(info.fifths, interval)

  function download(bytes: BlobPart, extension: string, type: string) {
    const base = score.fileName.replace(/\.[^.]+$/, '')
    const suffix = unchanged ? '' : ` (${keyName(newKey, info.mode)})`
    const url = URL.createObjectURL(new Blob([bytes], { type }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${base}${suffix}${extension}`.replaceAll('♯', '#').replaceAll('♭', 'b')
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-8 lg:grid-cols-[20rem_1fr]">
      <aside className="space-y-5 self-start rounded-3xl bg-panel p-5 lg:sticky lg:top-4">
        <div>
          <h1 className="text-xl font-semibold break-words">{info.title ?? score.fileName}</h1>
          <p className="mt-1 text-sm text-muted">
            {info.parts.join(', ')} · {info.measures} bars
          </p>
          <p className="mt-1 text-sm text-muted">
            Key signature: {keySignature(info.fifths)} ({keyName(info.fifths, info.mode)})
          </p>
        </div>

        <Segmented
          label="Transpose by"
          value={method}
          onChange={setMethod}
          options={[['key', 'Key'], ['semitones', 'Semitones']]}
        />

        {method === 'key' ? (
          <>
            <label className="block text-sm font-medium">
              New key
              <select
                className="mt-1 w-full rounded-lg border border-edge bg-panel p-2.5"
                value={targetKey}
                onChange={(e) => setTargetKey(Number(e.target.value))}
              >
                {TARGET_KEYS.map((f) => (
                  <option key={f} value={f}>
                    {keyName(f, info.mode)} — {keySignature(f)}
                  </option>
                ))}
              </select>
            </label>
            <Segmented
              label="Direction"
              value={direction}
              onChange={setDirection}
              options={[['up', 'Up'], ['down', 'Down']]}
            />
          </>
        ) : (
          <Stepper label="Semitones" value={semitones} min={-11} max={11} onChange={setSemitones} />
        )}

        <Stepper label="Extra octaves" value={octaves} min={-2} max={2} onChange={setOctaves} />

        <p className="rounded-xl bg-accent/15 p-3 text-sm text-purple-100" aria-live="polite">
          {unchanged ? (
            'Choose a key or interval to transpose.'
          ) : (
            <>
              Now in <strong data-testid="new-key">{keyName(newKey, info.mode)}</strong> (
              {distance > 0 ? '+' : ''}
              {distance} semitones)
            </>
          )}
        </p>

        {result && result.warnings.length > 0 && (
          <ul className="space-y-1 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-200">
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}

        {result?.museScore && (
          <button
            type="button"
            className="primary-button w-full"
            onClick={() =>
              download(
                result.museScore!.bytes as Uint8Array<ArrayBuffer>,
                result.museScore!.extension,
                'application/octet-stream',
              )
            }
          >
            Download MuseScore
          </button>
        )}
        <button
          type="button"
          className={`${result?.museScore ? 'ghost-button' : 'primary-button'} w-full`}
          disabled={!result}
          onClick={() =>
            result &&
            download(result.musicXml, '.musicxml', 'application/vnd.recordare.musicxml+xml')
          }
        >
          Download MusicXML
        </button>
        <button type="button" className="ghost-button w-full" onClick={onClose}>
          Open another file
        </button>
      </aside>

      <section className="min-w-0 space-y-4">
        <Segmented
          label="Preview"
          hideLabel
          value={view}
          onChange={setView}
          options={[['original', 'Original'], ['transposed', 'Transposed']]}
        />
        {result ? (
          <ScorePreview xml={view === 'original' ? score.musicXml : result.musicXml} />
        ) : (
          <p role="alert" className="text-rose-300">This score could not be transposed.</p>
        )}
      </section>
    </main>
  )
}

function Segmented<T extends string>(props: {
  label: string
  hideLabel?: boolean
  value: T
  options: [T, string][]
  onChange: (value: T) => void
}) {
  return (
    <fieldset>
      <legend className={props.hideLabel ? 'sr-only' : 'mb-1 text-sm font-medium'}>
        {props.label}
      </legend>
      <div className="flex gap-1 rounded-xl bg-white/5 p-1">
        {props.options.map(([value, text]) => (
          <button
            key={value}
            type="button"
            aria-pressed={props.value === value}
            onClick={() => props.onChange(value)}
            className={`chip flex-1 ${
              props.value === value ? 'bg-accent-deep shadow-sm' : 'text-muted hover:text-white'
            }`}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function Stepper(props: {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  const button = (delta: number, symbol: ReactNode, name: string) => (
    <button
      type="button"
      className="ghost-button"
      aria-label={`${name} ${props.label.toLowerCase()}`}
      disabled={props.value + delta < props.min || props.value + delta > props.max}
      onClick={() => props.onChange(props.value + delta)}
    >
      {symbol}
    </button>
  )
  return (
    <div>
      <span className="text-sm font-medium">{props.label}</span>
      <div className="mt-1 flex items-center justify-between gap-3">
        {button(-1, '−', 'Lower')}
        <output className="text-lg font-semibold tabular-nums">
          {props.value > 0 ? `+${props.value}` : props.value}
        </output>
        {button(1, '+', 'Raise')}
      </div>
    </div>
  )
}
