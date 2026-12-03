/** A small PDF writer: one JPEG picture on each A4 page. */

export interface PageImage {
  jpeg: Uint8Array
  /** Size of the picture in pixels. */
  width: number
  height: number
}

/** A4 in PDF points. */
const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89

export function imagesToPdf(pages: PageImage[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0

  function write(data: string | Uint8Array) {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data
    chunks.push(bytes)
    length += bytes.length
  }

  function object(id: number, dictionary: string, stream?: Uint8Array) {
    offsets[id] = length
    write(`${id} 0 obj\n`)
    if (stream) {
      write(`<< ${dictionary} /Length ${stream.length} >>\nstream\n`)
      write(stream)
      write('\nendstream\nendobj\n')
    } else {
      write(`<< ${dictionary} >>\nendobj\n`)
    }
  }

  // Objects 1 and 2 are the catalog and page list; each page then takes three.
  const pageId = (index: number) => 3 + index * 3

  write('%PDF-1.4\n')
  // Bytes above 127 tell file tools that this PDF holds binary data.
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  object(1, '/Type /Catalog /Pages 2 0 R')
  const kids = pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')
  object(2, `/Type /Pages /Kids [${kids}] /Count ${pages.length}`)

  pages.forEach((page, index) => {
    const id = pageId(index)
    // Fit the picture on the page, against the top edge and centred.
    const scale = Math.min(PAGE_WIDTH / page.width, PAGE_HEIGHT / page.height)
    const width = page.width * scale
    const height = page.height * scale
    const place = [width, 0, 0, height, (PAGE_WIDTH - width) / 2, PAGE_HEIGHT - height]
    object(
      id,
      `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
        `/Resources << /XObject << /Im ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R`,
    )
    object(id + 1, '', encoder.encode(`q ${place.map((n) => n.toFixed(2)).join(' ')} cm /Im Do Q`))
    object(
      id + 2,
      `/Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
      page.jpeg,
    )
  })

  const count = 3 + pages.length * 3
  const table = length
  write(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let id = 1; id < count; id++) write(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  write(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`)

  const output = new Uint8Array(length)
  let position = 0
  for (const chunk of chunks) {
    output.set(chunk, position)
    position += chunk.length
  }
  return output
}
