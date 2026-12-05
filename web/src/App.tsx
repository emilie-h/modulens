import { useEffect, useRef, useState } from 'react'
import { BOT_CHECK, takeToken } from './core/botCheck'
import { loadDocument } from './core/document'
import { MAX_FILE_BYTES } from './core/musicxml/load'
import { ScoreError } from './core/musicxml/xml'
import { MAX_PDF_BYTES, PDF_SERVICE, convertPdf, type PdfProgress } from './core/pdfService'
import { Faq } from './features/info/Faq'
import { PolicyPage, isPolicy } from './features/info/Policies'
import { SiteFooter } from './features/info/SiteFooter'
import { clearHash, useHash } from './features/info/useHash'
import { PdfCheck } from './features/upload/BotCheck'
import { Hero } from './features/upload/Hero'
import { PdfConversion } from './features/upload/PdfConversion'
import { usePageDrop } from './features/upload/usePageDrop'
import { SAMPLE_SCORE } from './features/upload/sample'
import { Workspace } from './features/workspace/Workspace'
import type { ScoreDocument } from './core/document'

export function App() {
  const [score, setScore] = useState<{ id: number; document: ScoreDocument; notes: string[] }>()
  const [conversion, setConversion] = useState<{ fileName: string; progress: PdfProgress }>()
  const [unchecked, setUnchecked] = useState<File>() // a PDF waiting for the robot check
  const [error, setError] = useState('')
  const running = useRef<AbortController>(null)

  function open(fileName: string, bytes: Uint8Array, notes: string[] = []) {
    try {
      setScore({ id: Date.now(), document: loadDocument(fileName, bytes), notes })
      setError('')
    } catch (problem) {
      setError(
        problem instanceof ScoreError ? problem.message : 'This score could not be read.',
      )
    }
  }

  function cancelConversion() {
    running.current?.abort()
    running.current = null
    setConversion(undefined)
    setUnchecked(undefined)
  }

  function goHome() {
    // Reading a PDF takes minutes, so do not throw it away on one stray click.
    if (conversion && !window.confirm('Stop reading this PDF and go back to the start?')) return
    cancelConversion()
    clearHash()
    setScore(undefined)
    setError('')
  }

  async function openPdf(file: File, token = BOT_CHECK ? takeToken() : undefined) {
    if (file.size > MAX_PDF_BYTES) {
      setError('This PDF is larger than 20 MB.')
      return
    }
    setUnchecked(BOT_CHECK && !token ? file : undefined)
    if (BOT_CHECK && !token) {
      setError('')
      return
    }
    const controller = new AbortController()
    running.current = controller
    setError('')
    setConversion({ fileName: file.name, progress: { stage: 'uploading' } })
    try {
      const { musicXml, warnings } = await convertPdf(file, {
        signal: controller.signal,
        token,
        onProgress: (progress) => {
          if (!controller.signal.aborted) setConversion({ fileName: file.name, progress })
        },
      })
      if (controller.signal.aborted) return
      open(file.name.replace(/\.pdf$/i, '.musicxml'), musicXml, warnings)
    } catch (problem) {
      if (controller.signal.aborted) return
      setError(problem instanceof ScoreError ? problem.message : 'This PDF could not be read.')
    }
    setConversion(undefined)
  }

  async function openFile(file: File) {
    cancelConversion() // a newer file replaces one still being read
    clearHash() // a file can be dropped on a policy page
    if (PDF_SERVICE && /\.pdf$/i.test(file.name)) return openPdf(file)
    // Check the size first so a huge file is never read into memory.
    if (file.size > MAX_FILE_BYTES) {
      setError('This file is larger than 10 MB.')
      return
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    open(file.name, bytes)
  }

  const dragging = usePageDrop(openFile)
  const hash = useHash()
  const policy = !score && !conversion && !unchecked && isPolicy(hash) ? hash : undefined
  const away = Boolean(score || conversion || unchecked || policy)

  // A file can be dropped while reading far down the main page: show what happens to it.
  useEffect(() => {
    if (away || error) window.scrollTo({ top: 0, behavior: 'instant' })
  }, [away, policy, error])

  return (
    <div className="page">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 bg-night/80 px-5 py-3 backdrop-blur">
        <button
          type="button"
          className="flex cursor-pointer items-center gap-3 rounded-xl"
          aria-label="Modulens, back to the start page"
          onClick={goHome}
        >
          <span className="flex size-10 items-center justify-center rounded-xl bg-panel text-xl text-accent" aria-hidden="true">
            ♪
          </span>
          <span className="text-2xl font-bold tracking-tight">
            Modu<span className="text-accent">lens</span>
          </span>
        </button>
        {away && (
          <button type="button" className="ghost-button" onClick={goHome}>
            <span aria-hidden="true">← </span>Back to start
          </button>
        )}
      </header>

      {error && (
        <p role="alert" className="mx-auto mt-4 max-w-3xl rounded-xl bg-rose-500/15 px-4 py-3 text-center text-rose-200">
          {error}
        </p>
      )}

      {conversion ? (
        <PdfConversion
          fileName={conversion.fileName}
          progress={conversion.progress}
          onCancel={cancelConversion}
        />
      ) : unchecked ? (
        <PdfCheck
          fileName={unchecked.name}
          onToken={(token) => openPdf(unchecked, token)}
          onProblem={(message) => {
            setUnchecked(undefined)
            setError(message)
          }}
          onCancel={cancelConversion}
        />
      ) : score ? (
        <Workspace
          key={score.id}
          score={score.document}
          notes={score.notes}
          onClose={goHome}
        />
      ) : policy ? (
        <>
          <PolicyPage id={policy} />
          <SiteFooter />
        </>
      ) : (
        <>
          <main className="flex flex-1 flex-col">
            <Hero
              dragging={dragging}
              onFile={openFile}
              onSample={() => open('Morning Light.musicxml', new TextEncoder().encode(SAMPLE_SCORE))}
            />
            <Faq />
          </main>
          <SiteFooter />
        </>
      )}

      {dragging && away && (
        <div className="pointer-events-none fixed inset-3 z-10 flex items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-night/90 text-2xl font-semibold text-white">
          Drop to open this score
        </div>
      )}
    </div>
  )
}
