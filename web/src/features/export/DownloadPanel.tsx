import { useState } from 'react'
import type { Transposed } from '../../core/document'
import { exportScore, formatsFor, type FormatId } from './formats'

interface Props {
  score: Transposed | null
  /** File name without an extension. */
  baseName: string
}

export function DownloadPanel({ score, baseName }: Props) {
  const formats = score ? formatsFor(score) : []
  const [chosen, setChosen] = useState<FormatId>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // MuseScore input defaults to MuseScore, everything else to MusicXML.
  const format = formats.find((f) => f.id === chosen) ?? formats[0]

  async function download() {
    if (!score || !format) return
    setBusy(true)
    setError('')
    try {
      const file = await exportScore(score, format.id)
      save(file.data, `${baseName}${file.extension}`, file.type)
    } catch {
      setError(`The ${format.name} file could not be made. Try another format.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium">
        Download as
        <select
          className="mt-1 w-full rounded-lg border border-edge bg-panel p-2.5"
          value={format?.id ?? ''}
          disabled={!score}
          onChange={(e) => {
            setChosen(e.target.value as FormatId)
            setError('')
          }}
        >
          {formats.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name} — {f.description}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="primary-button w-full"
        disabled={!format || busy}
        onClick={download}
      >
        {busy ? `Making ${format?.name}…` : `Download ${format?.name ?? ''}`}
      </button>
      {error && (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      )}
    </div>
  )
}

function save(data: BlobPart, fileName: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
