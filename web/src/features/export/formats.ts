/** The formats a score can be downloaded in. */
import type { Transposed } from '../../core/document'
import { toMxl } from '../../core/export/mxl'
import { imagesToPdf, type PageImage } from '../../core/export/pdf'
import type { ExportRequest, ExportResponse } from '../workspace/renderer.worker'

export type FormatId = 'musescore' | 'musicxml' | 'mxl' | 'pdf' | 'midi'

export interface Format {
  id: FormatId
  /** Used on the download button. */
  name: string
  description: string
}

const FORMATS: Format[] = [
  { id: 'musescore', name: 'MuseScore', description: 'keeps your layout' },
  { id: 'musicxml', name: 'MusicXML', description: 'for notation software' },
  { id: 'mxl', name: 'MXL', description: 'compressed MusicXML' },
  { id: 'pdf', name: 'PDF', description: 'to print or share' },
  { id: 'midi', name: 'MIDI', description: 'for playback' },
]

/** MuseScore output is only possible when the input was a MuseScore file. */
export function formatsFor(score: Transposed): Format[] {
  return FORMATS.filter((f) => f.id !== 'musescore' || score.museScore)
}

export interface ExportedFile {
  data: BlobPart
  extension: string
  type: string
}

export async function exportScore(score: Transposed, format: FormatId): Promise<ExportedFile> {
  switch (format) {
    case 'musescore': {
      const { bytes, extension } = score.museScore!
      return { data: bytes as Uint8Array<ArrayBuffer>, extension, type: 'application/octet-stream' }
    }
    case 'musicxml':
      return {
        data: score.musicXml,
        extension: '.musicxml',
        type: 'application/vnd.recordare.musicxml+xml',
      }
    case 'mxl':
      return {
        data: toMxl(score.musicXml),
        extension: '.mxl',
        type: 'application/vnd.recordare.musicxml',
      }
    case 'midi': {
      const response = await runWorker({ xml: score.musicXml, export: 'midi' })
      if (!('midi' in response)) throw new Error('no MIDI')
      const data = Uint8Array.from(atob(response.midi), (c) => c.charCodeAt(0))
      return { data, extension: '.mid', type: 'audio/midi' }
    }
    case 'pdf': {
      const response = await runWorker({ xml: score.musicXml, export: 'pages' })
      if (!('pages' in response)) throw new Error('no pages')
      const images: PageImage[] = []
      // One at a time: each full page picture takes a lot of memory.
      for (const svg of response.pages) images.push(await rasterise(svg))
      return { data: imagesToPdf(images), extension: '.pdf', type: 'application/pdf' }
    }
  }
}

function runWorker(request: ExportRequest): Promise<ExportResponse> {
  const worker = new Worker(new URL('../workspace/renderer.worker.ts', import.meta.url), {
    type: 'module',
  })
  return new Promise<ExportResponse>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ExportResponse>) => resolve(data)
    worker.onerror = () => reject(new Error('export worker failed'))
    worker.postMessage(request)
  }).finally(() => worker.terminate())
}

/** A4 at 300 dots per inch. */
const PRINT_WIDTH = 2480
const PRINT_HEIGHT = 3508

async function rasterise(svg: string): Promise<PageImage> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = PRINT_WIDTH
    canvas.height = PRINT_HEIGHT
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, PRINT_WIDTH, PRINT_HEIGHT)
    context.drawImage(image, 0, 0, PRINT_WIDTH, PRINT_HEIGHT)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92))
    if (!blob) throw new Error('page could not be drawn')
    return {
      jpeg: new Uint8Array(await blob.arrayBuffer()),
      width: PRINT_WIDTH,
      height: PRINT_HEIGHT,
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}
