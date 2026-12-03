/** Talks to the recognition service (server/), which turns a PDF score into MusicXML. */
import { ScoreError } from './musicxml/xml'

/**
 * Where the service is. The dev server forwards /api to a local one (vite.config.ts).
 * A build offers PDF input only when VITE_PDF_SERVICE_URL is set.
 */
export const PDF_SERVICE: string =
  import.meta.env.VITE_PDF_SERVICE_URL || (import.meta.env.DEV ? '/api' : '')

export const MAX_PDF_BYTES = 20 * 1024 * 1024

export type PdfProgress =
  | { stage: 'uploading' }
  | { stage: 'queued' }
  /** `total` is 0 until the pages have been counted. */
  | { stage: 'reading'; done: number; total: number }

export interface PdfResult {
  musicXml: Uint8Array
  warnings: string[]
}

interface Options {
  signal: AbortSignal
  onProgress: (progress: PdfProgress) => void
  base?: string
  pollMilliseconds?: number
  fetch?: typeof fetch
}

interface Status {
  status: 'queued' | 'running' | 'done' | 'error'
  page?: number
  pages?: number
  warnings?: string[]
  error?: string
}

const UNREACHABLE = 'Could not reach the PDF service. Check that it is running, then try again.'
/** Failed status checks in a row before giving up. */
const MAX_FAILURES = 5

export async function convertPdf(file: Blob, options: Options): Promise<PdfResult> {
  const { signal, onProgress, base = PDF_SERVICE, pollMilliseconds = 1500 } = options
  const send = options.fetch ?? ((input, init) => fetch(input, init))

  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await send(`${base}${path}`, { ...init, signal })
    } catch (problem) {
      signal.throwIfAborted()
      throw new ScoreError(UNREACHABLE, { cause: problem })
    }
  }

  async function failure(response: Response): Promise<ScoreError> {
    const body = (await response.json().catch(() => null)) as { error?: string } | null
    if (response.status === 404 && body) {
      return new ScoreError(
        'The conversion was lost: the service restarted or it took too long. Upload the file again.',
      )
    }
    return new ScoreError(body?.error ?? UNREACHABLE)
  }

  onProgress({ stage: 'uploading' })
  const upload = await request('/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf' },
    body: file,
  })
  if (!upload.ok) throw await failure(upload)
  const { id } = (await upload.json()) as { id: string }
  onProgress({ stage: 'queued' })

  let failures = 0
  for (;;) {
    await pause(pollMilliseconds, signal)
    let status: Status
    try {
      const response = await request(`/jobs/${id}`)
      if (!response.ok) {
        if (response.status === 404) failures = MAX_FAILURES // gone for good
        throw await failure(response)
      }
      status = (await response.json()) as Status
    } catch (problem) {
      signal.throwIfAborted()
      failures += 1
      // A busy machine can miss a check; the job itself carries on.
      if (failures < MAX_FAILURES) continue
      throw problem
    }
    failures = 0

    if (status.status === 'error') {
      throw new ScoreError(status.error ?? 'The score could not be read.')
    }
    if (status.status === 'done') {
      const result = await request(`/jobs/${id}/result`)
      if (!result.ok) throw await failure(result)
      return {
        musicXml: new Uint8Array(await result.arrayBuffer()),
        warnings: status.warnings ?? [],
      }
    }
    onProgress(
      status.status === 'queued'
        ? { stage: 'queued' }
        : { stage: 'reading', done: status.page ?? 0, total: status.pages ?? 0 },
    )
  }
}

function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const abort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, milliseconds)
    signal.addEventListener('abort', abort, { once: true })
  })
}

/** A page takes roughly this long to read. Only used to keep the bar moving. */
const SECONDS_PER_STEP = 40

/**
 * How far along a conversion is, from 0 to 1. The service reports whole pages, so
 * between reports the bar creeps forward, but never as far as the next report.
 */
export function progressFraction(progress: PdfProgress, secondsInStep: number): number {
  const creep = 0.9 * (1 - Math.exp(-secondsInStep / SECONDS_PER_STEP))
  if (progress.stage === 'uploading') return 0.02
  if (progress.stage === 'queued') return 0.04
  const { done, total } = progress
  if (total === 0) return 0.06
  // Notes take most of the bar; the words are read once every page is done.
  if (done >= total) return 0.88 + 0.12 * creep
  return 0.08 + (0.8 * (done + creep)) / total
}

export function progressLabel(progress: PdfProgress): string {
  if (progress.stage === 'uploading') return 'Uploading'
  if (progress.stage === 'queued') return 'Waiting for its turn'
  const { done, total } = progress
  if (total === 0) return 'Preparing the pages'
  if (done >= total) return 'Reading the lyrics'
  return `Reading the notes on page ${done + 1} of ${total}`
}
