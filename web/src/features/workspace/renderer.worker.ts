/** Draws and exports scores with Verovio away from the main thread. */
import { VerovioToolkit } from 'verovio/esm'
import createVerovioModule from 'verovio/wasm'
import { buildPlayback, type Step } from '../../core/playback/timeline'

export interface RenderRequest {
  id: number
  xml: string
  page: number
}

/** Asks for the notes of a score, and where the cursor goes while they sound. */
export interface PlaybackRequest {
  id: number
  xml: string
  playback: true
}

export type PlaybackResponse =
  | { id: number; xml: string; midi: string; steps: Step[]; end: number }
  | { id: number; failed: true }

/** Asks for a whole score at once. Send it to a worker of its own: it changes the layout. */
export interface ExportRequest {
  xml: string
  export: 'pages' | 'midi'
}

export type ExportResponse = { pages: string[] } | { midi: string } | { error: true }

export type RenderResponse =
  | { id: number; svg: string; page: number; pageCount: number }
  | { id: number; error: string }

const toolkit = createVerovioModule().then((module) => {
  const instance = new VerovioToolkit(module)
  instance.setOptions({
    pageWidth: 2100,
    pageHeight: 2970,
    scale: 40,
    breaks: 'auto',
    footer: 'none',
    // Short scores get a short page instead of a mostly blank one.
    adjustPageHeight: true,
    svgViewBox: true,
  })
  return instance
})

let loaded = ''

async function exportScore(request: ExportRequest): Promise<ExportResponse> {
  try {
    const verovio = await toolkit
    // Printing wants full pages, with the size written on each picture.
    verovio.setOptions({ adjustPageHeight: false, svgViewBox: false })
    if (!verovio.loadData(request.xml)) throw new Error('load failed')
    if (request.export === 'midi') return { midi: verovio.renderToMIDI() }
    const count = verovio.getPageCount()
    return { pages: Array.from({ length: count }, (_, i) => verovio.renderToSVG(i + 1)) }
  } catch {
    return { error: true }
  }
}

function load(verovio: VerovioToolkit, xml: string) {
  if (xml === loaded) return
  loaded = ''
  if (!verovio.loadData(xml)) throw new Error('load failed')
  loaded = xml
}

self.onmessage = async ({ data }: MessageEvent<RenderRequest | ExportRequest | PlaybackRequest>) => {
  if ('export' in data) {
    self.postMessage(await exportScore(data))
    return
  }
  const { id, xml } = data
  if ('playback' in data) {
    try {
      const verovio = await toolkit
      load(verovio, xml)
      self.postMessage({ id, xml, ...buildPlayback(verovio) } satisfies PlaybackResponse)
    } catch {
      self.postMessage({ id, failed: true } satisfies PlaybackResponse)
    }
    return
  }
  try {
    const verovio = await toolkit
    load(verovio, xml)
    const pageCount = verovio.getPageCount()
    const page = Math.min(Math.max(data.page, 1), pageCount)
    const svg = verovio.renderToSVG(page)
    self.postMessage({ id, svg, page, pageCount } satisfies RenderResponse)
  } catch {
    self.postMessage({ id, error: 'This score could not be drawn.' } satisfies RenderResponse)
  }
}
