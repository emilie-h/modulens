import { describe, expect, it } from 'vitest'
import { loadMusicXml } from '../musicxml/load'
import { toMxl } from './mxl'
import { imagesToPdf } from './pdf'

describe('toMxl', () => {
  it('can be opened again', () => {
    const xml = '<?xml version="1.0" encoding="UTF-8"?><score-partwise><part-list/></score-partwise>'
    expect(loadMusicXml('a.mxl', toMxl(xml))).toBe(xml)
  })
})

describe('imagesToPdf', () => {
  const page = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 2480, height: 3508 }
  const pdf = imagesToPdf([page, page])
  // One character per byte, so positions in the text are positions in the file.
  const text = String.fromCharCode(...pdf)

  it('has one page for each picture', () => {
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('/Count 2')
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(2)
  })

  it('points the cross reference table at every object', () => {
    const table = Number(/startxref\n(\d+)/.exec(text)![1])
    expect(text.slice(table, table + 4)).toBe('xref')
    const offsets = [...text.slice(table).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]))
    expect(offsets).toHaveLength(8)
    offsets.forEach((offset, i) => expect(text.slice(offset)).toMatch(new RegExp(`^${i + 1} 0 obj`)))
  })
})
