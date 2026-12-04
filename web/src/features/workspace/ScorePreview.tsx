import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PlaybackBar } from '../playback/PlaybackBar'
import { usePlayback } from '../playback/usePlayback'
import type { PlaybackResponse, RenderRequest, RenderResponse } from './renderer.worker'

interface Rendered {
  url: string
  page: number
  pageCount: number
}

interface Props {
  xml: string
  /** Extra controls for the bar above the score. */
  controls?: ReactNode
}

export function ScorePreview({ xml, controls }: Props) {
  const worker = useRef<Worker | null>(null)
  const latest = useRef(0)
  const [page, setPage] = useState(1)
  const [rendered, setRendered] = useState<Rendered>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(true)
  const playback = usePlayback(worker, xml)
  // The worker is set up once, so it reaches the newest handler through a ref.
  const receive = useRef(playback.receive)
  receive.current = playback.receive
  const { cursor, playing } = playback

  useEffect(() => {
    const instance = new Worker(new URL('./renderer.worker.ts', import.meta.url), {
      type: 'module',
    })
    instance.onmessage = ({ data }: MessageEvent<RenderResponse | PlaybackResponse>) => {
      if ('midi' in data || 'failed' in data) {
        receive.current(data)
        return
      }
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

  // Turn the page with the music.
  useEffect(() => {
    if (cursor) setPage(cursor.page)
  }, [cursor?.page, playing])

  return (
    <div>
      <PlaybackBar playback={playback} page={page}>
        {controls}
      </PlaybackBar>
      <div className="min-h-96 overflow-hidden rounded-b-2xl bg-white pt-2">
        {error ? (
          <p role="alert" className="p-12 text-center text-rose-700">
            {error}
          </p>
        ) : rendered ? (
          <div
            className="relative cursor-pointer"
            title="Click a bar to jump to it"
            onClick={(e) => {
              if (busy) return
              const box = e.currentTarget.getBoundingClientRect()
              playback.jump({
                page: rendered.page,
                x: (e.clientX - box.left) / box.width,
                y: (e.clientY - box.top) / box.height,
              })
            }}
          >
            <img
              data-testid="score-page"
              data-busy={busy}
              src={rendered.url}
              alt={`Score page ${rendered.page} of ${pageCount}`}
              className={`block w-full transition-opacity ${busy ? 'opacity-50' : ''}`}
            />
            {cursor && cursor.page === rendered.page && !busy && (
              <div
                ref={keepInView}
                data-testid="play-cursor"
                aria-hidden="true"
                className="play-cursor"
                style={{
                  left: `${cursor.left * 100}%`,
                  width: `${(cursor.right - cursor.left) * 100}%`,
                  top: `${cursor.top * 100}%`,
                  height: `${(cursor.bottom - cursor.top) * 100}%`,
                }}
              />
            )}
          </div>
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

/** Scrolls only when the line of music being played is off the screen. */
function keepInView(cursor: HTMLDivElement | null) {
  if (!cursor) return
  const { top, bottom } = cursor.getBoundingClientRect()
  // The header and the playback controls cover the top of the window.
  if (top < 140 || bottom > window.innerHeight) cursor.scrollIntoView({ block: 'center', behavior: 'smooth' })
}
