import { useState } from 'react'
import { loadDocument } from './core/document'
import { MAX_FILE_BYTES } from './core/musicxml/load'
import { ScoreError } from './core/musicxml/xml'
import { Hero } from './features/upload/Hero'
import { usePageDrop } from './features/upload/usePageDrop'
import { SAMPLE_SCORE } from './features/upload/sample'
import { Workspace } from './features/workspace/Workspace'
import type { ScoreDocument } from './core/document'

export function App() {
  const [score, setScore] = useState<{ id: number; document: ScoreDocument }>()
  const [error, setError] = useState('')

  function open(fileName: string, bytes: Uint8Array) {
    try {
      setScore({ id: Date.now(), document: loadDocument(fileName, bytes) })
      setError('')
    } catch (problem) {
      setError(
        problem instanceof ScoreError ? problem.message : 'This score could not be read.',
      )
    }
  }

  async function openFile(file: File) {
    // Check the size first so a huge file is never read into memory.
    if (file.size > MAX_FILE_BYTES) {
      setError('This file is larger than 10 MB.')
      return
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    open(file.name, bytes)
  }

  const dragging = usePageDrop(openFile)

  return (
    <div className="page">
      <header className="flex items-center gap-3 px-5 py-4">
        <span className="flex size-10 items-center justify-center rounded-xl bg-panel text-xl text-accent" aria-hidden="true">
          ♪
        </span>
        <span className="text-2xl font-bold tracking-tight">
          Modu<span className="text-accent">lens</span>
        </span>
      </header>

      {error && (
        <p role="alert" className="mx-auto mt-4 max-w-3xl rounded-xl bg-rose-500/15 px-4 py-3 text-center text-rose-200">
          {error}
        </p>
      )}

      {score ? (
        <Workspace key={score.id} score={score.document} onClose={() => setScore(undefined)} />
      ) : (
        <main className="flex flex-1 flex-col">
          <Hero
            dragging={dragging}
            onFile={openFile}
            onSample={() => open('Morning Light.musicxml', new TextEncoder().encode(SAMPLE_SCORE))}
          />
        </main>
      )}

      {dragging && score && (
        <div className="pointer-events-none fixed inset-3 z-10 flex items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-night/90 text-2xl font-semibold text-white">
          Drop to open this score
        </div>
      )}
    </div>
  )
}
