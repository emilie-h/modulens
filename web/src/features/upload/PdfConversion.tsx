import { useEffect, useState } from 'react'
import { progressFraction, progressLabel, type PdfProgress } from '../../core/pdfService'

interface Props {
  fileName: string
  progress: PdfProgress
  onCancel: () => void
}

export function PdfConversion({ fileName, progress, onCancel }: Props) {
  const label = progressLabel(progress)
  const [started] = useState(() => Date.now())
  const [step, setStep] = useState({ label, since: started })
  const [now, setNow] = useState(started)
  if (step.label !== label) setStep({ label, since: Date.now() })

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])

  const percent = Math.floor(100 * progressFraction(progress, Math.max(0, now - step.since) / 1000))
  const elapsed = Math.max(0, Math.floor((now - started) / 1000))

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-16">
      <div className="rounded-3xl bg-panel p-7">
        <h1 className="text-xl font-semibold break-words">Reading {fileName}</h1>
        <progress className="progress mt-6" max={100} value={percent} aria-label="Conversion progress" />
        <div className="mt-3 flex justify-between gap-4 text-sm">
          <span aria-live="polite">{label}…</span>
          <span className="text-muted tabular-nums">
            {percent}% · {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
          </span>
        </div>
        <p className="mt-4 text-sm text-muted">
          Each page can take about a minute. Keep this tab open. Check the result against your
          PDF: notes and words can be misread.
        </p>
        <button type="button" className="ghost-button mt-6 w-full" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </main>
  )
}
