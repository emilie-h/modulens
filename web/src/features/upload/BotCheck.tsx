import { useEffect, useRef } from 'react'
import { showCheck, type CheckEvents } from '../../core/botCheck'

/** Cloudflare's box that tells people from robots (core/botCheck.ts). */
export function BotCheck(events: CheckEvents) {
  const box = useRef<HTMLDivElement>(null)
  const latest = useRef(events)
  useEffect(() => {
    latest.current = events
  })
  useEffect(
    () =>
      showCheck(box.current!, {
        onToken: (token) => latest.current.onToken(token),
        onProblem: (message) => latest.current.onProblem(message),
      }),
    [],
  )
  return <div ref={box} className="bot-check" />
}

/** For a PDF chosen before the check was passed: nothing is sent or read until it is. */
export function PdfCheck({ fileName, onCancel, ...events }: CheckEvents & { fileName: string; onCancel: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 py-16">
      <div className="rounded-3xl bg-panel p-7 text-center">
        <h1 className="text-xl font-semibold break-words">Before reading {fileName}</h1>
        <p className="mt-3 mb-6 text-sm text-muted">One quick check that you are not a robot.</p>
        <BotCheck {...events} />
        <button type="button" className="ghost-button mt-6 w-full" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </main>
  )
}
