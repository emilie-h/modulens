import { useEffect, useRef, useState } from 'react'
import type { RenderRequest, RenderResponse } from './renderer.worker'

interface Rendered {
  url: string
  page: number
  pageCount: number
}

export function ScorePreview({ xml }: { xml: string }) {
  const worker = useRef<Worker | null>(null)
  const latest = useRef(0)
  const [page, setPage] = useState(1)
  const [rendered, setRendered] = useState<Rendered>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)

  useEffect(() => {
    const instance = new Worker(new URL('./renderer.worker.ts', import.meta.url), {
      type: 'module',
    })
    instance.onmessage = ({ data }: MessageEvent<RenderResponse>) => {
      if (data.id !== latest.current) return // a newer request replaced this one
      setBusy(false)
      if ('error' in data) {
        setError(data.error)
        return
      }
      setError('')
      setPage(data.page)
      // Shown through <img>, so nothing inside the SVG can run scripts.
      const url = URL.createObjectURL(new Blob([data.svg], { type: 'image/svg+xml' }))
      setRendered({ url, page: data.page, pageCount: data.pageCount })
    }
    instance.onerror = () => {
      setBusy(false)
      setError('The score viewer failed to start. Reload the page to try again.')
    }
    worker.current = instance
    return () => instance.terminate()
  }, [])

  useEffect(() => {
    setBusy(true)
    latest.current += 1
    worker.current?.postMessage({ id: latest.current, xml, page } satisfies RenderRequest)
  }, [xml, page])

  useEffect(() => {
    const url = rendered?.url
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [rendered?.url])

  const pageCount = rendered?.pageCount ?? 1

  return (
    <div>
      <div className="min-h-96 overflow-hidden rounded-2xl bg-white">
        {error ? (
          <p role="alert" className="p-12 text-center text-rose-700">
            {error}
          </p>
        ) : rendered ? (
          <img
            data-testid="score-page"
            data-busy={busy}
            src={rendered.url}
            alt={`Score page ${rendered.page} of ${pageCount}`}
            className={`block w-full transition-opacity ${busy ? 'opacity-50' : ''}`}
          />
        ) : (
          <p className="p-12 text-center text-slate-500">Drawing your score…</p>
        )}
      </div>
      {pageCount > 1 && (
        <nav aria-label="Score pages" className="mt-4 flex items-center justify-center gap-4">
          <button
            type="button"
            className="ghost-button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </button>
          <span className="text-sm text-muted">
            Page {page} of {pageCount}
          </span>
          <button
            type="button"
            className="ghost-button"
            disabled={page >= pageCount}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </div>
  )
}
