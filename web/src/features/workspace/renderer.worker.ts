/** Draws score pages with Verovio away from the main thread. */
import { VerovioToolkit } from 'verovio/esm'
import createVerovioModule from 'verovio/wasm'

export interface RenderRequest {
  id: number
  xml: string
  page: number
}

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

self.onmessage = async ({ data }: MessageEvent<RenderRequest>) => {
  const { id, xml } = data
  try {
    const verovio = await toolkit
    if (xml !== loaded) {
      loaded = ''
      if (!verovio.loadData(xml)) throw new Error('load failed')
      loaded = xml
    }
    const pageCount = verovio.getPageCount()
    const page = Math.min(Math.max(data.page, 1), pageCount)
    const svg = verovio.renderToSVG(page)
    self.postMessage({ id, svg, page, pageCount } satisfies RenderResponse)
  } catch {
    self.postMessage({ id, error: 'This score could not be drawn.' } satisfies RenderResponse)
  }
}
