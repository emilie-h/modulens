import { useMemo, useState } from 'react'
import { keyName, keySignature } from '../../core/keys'
import type { ScoreDocument } from '../../core/document'
import { intervalForSemitones, transposeKey } from '../../core/transpose/interval'
import { DownloadPanel } from '../export/DownloadPanel'
import { ScorePreview } from './ScorePreview'
import { TransposeControl } from './TransposeControl'

interface Props {
  score: ScoreDocument
  /** Things to check from reading the file, such as bars a PDF reader may have got wrong. */
  notes: string[]
  onClose: () => void
}

export function Workspace({ score, notes, onClose }: Props) {
  const { info } = score
  const [semitones, setSemitones] = useState(0)
  const [view, setView] = useState<'original' | 'transposed'>('transposed')

  const interval = intervalForSemitones(semitones, info.fifths)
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

  const baseName = `${score.fileName.replace(/\.[^.]+$/, '')}${
    unchanged ? '' : ` (${keyName(newKey, info.mode)})`
  }`
    .replaceAll('♯', '#')
    .replaceAll('♭', 'b')

  return (
    <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-8 lg:grid-cols-[20rem_1fr]">
      <aside className="space-y-5 self-start rounded-3xl bg-panel p-5 lg:sticky lg:top-20">
        <div>
          <h1 className="text-xl font-semibold break-words">{info.title ?? score.fileName}</h1>
          <p className="mt-1 text-sm text-muted">
            {info.parts.join(', ')} · {info.measures} bars
          </p>
          <p className="mt-1 text-sm text-muted">
            Key signature: {keySignature(info.fifths)} ({keyName(info.fifths, info.mode)})
          </p>
        </div>

        {result && notes.length + result.warnings.length > 0 && (
          <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl bg-amber-400/10 p-3 text-sm text-amber-200">
            {[...notes, ...result.warnings].map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}

        <DownloadPanel score={result} baseName={baseName} />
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
        {!result && (
          <p role="alert" className="text-rose-300">
            This score could not be transposed that far. Showing the original.
          </p>
        )}
        <ScorePreview
          xml={view === 'original' || !result ? score.musicXml : result.musicXml}
          controls={
            <TransposeControl
              semitones={semitones}
              keyName={keyName(newKey, info.mode)}
              onChange={(value) => {
                setSemitones(value)
                setView('transposed') // show what the button just did
              }}
            />
          }
        />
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
