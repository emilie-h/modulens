import { existsSync, readFileSync } from 'node:fs'
import { unzipSync, strToU8 } from 'fflate'
import { describe, expect, it } from 'vitest'
import { loadDocument } from '../document'
import { decodeText } from '../musicxml/load'
import { child, childText, children, descendants, parseXml, type Element } from '../musicxml/xml'
import { midiOf, type Step } from '../transpose/interval'
import { mscxToMusicXml } from './toMusicXml'
import { transposeMscx } from './transpose'

const note = (pitch: number, tpc: number, extra = '') =>
  `<Note>${extra}<pitch>${pitch}</pitch><tpc>${tpc}</tpc></Note>`
const chord = (type: string, notes: string, extra = '') =>
  `<Chord><durationType>${type}</durationType>${extra}${notes}</Chord>`

const mscx = (bars: string[], version = '4.00', part = '') => `<?xml version="1.0" encoding="UTF-8"?>
<museScore version="${version}"><Score>
<Part id="1"><Staff id="1"><StaffType group="pitched"/></Staff><trackName>Flute</trackName>${part}</Part>
<Staff id="1">${bars.map((b) => `<Measure><voice>${b}</voice></Measure>`).join('')}</Staff>
</Score></museScore>`

const UP_TONE = { steps: 1, semitones: 2 }

const values = (xml: string, name: string) =>
  descendants(parseXml(xml), name).map((e) => e.textContent?.trim())

describe('transposeMscx', () => {
  it('updates pitch and spelling together', () => {
    const { xml } = transposeMscx(mscx([chord('whole', note(60, 14))]), UP_TONE)
    expect(values(xml, 'pitch')).toEqual(['62'])
    expect(values(xml, 'tpc')).toEqual(['16']) // D
  })

  it('adds the key signature MuseScore leaves out for C major', () => {
    const { xml } = transposeMscx(mscx([chord('whole', note(60, 14))]), UP_TONE)
    expect(values(xml, 'accidental')).toEqual(['2'])
    const newer = transposeMscx(mscx([chord('whole', note(60, 14))], '4.20'), UP_TONE)
    expect(values(newer.xml, 'concertKey')).toEqual(['2'])
  })

  it('rewrites printed accidentals for the new key', () => {
    // C sharp in G major, up a minor third: E natural in B flat major.
    const sharp = '<Accidental><subtype>accidentalSharp</subtype></Accidental>'
    const source = mscx([
      `<KeySig><accidental>1</accidental></KeySig>${chord('half', note(61, 21, sharp))}${chord('half', note(61, 21))}`,
    ])
    const { xml } = transposeMscx(source, { steps: 2, semitones: 3 })
    expect(values(xml, 'subtype')).toEqual(['accidentalNatural'])
    expect(values(xml, 'accidental')).toEqual(['-2'])
  })

  it('keeps the concert and written pitch of a transposing instrument in step', () => {
    const clarinet =
      '<Instrument><transposeDiatonic>-1</transposeDiatonic><transposeChromatic>-2</transposeChromatic></Instrument>'
    // Sounding B flat 3, written C4.
    const source = mscx(
      [chord('whole', '<Note><pitch>58</pitch><tpc>12</tpc><tpc2>14</tpc2></Note>')],
      '4.00',
      clarinet,
    )
    const { xml } = transposeMscx(source, UP_TONE)
    expect(values(xml, 'pitch')).toEqual(['60'])
    expect(values(xml, 'tpc')).toEqual(['14'])
    expect(values(xml, 'tpc2')).toEqual(['16'])
    const preview = parseXml(mscxToMusicXml(xml).xml)
    expect(descendants(preview, 'step')[0].textContent).toBe('D')
    expect(descendants(preview, 'chromatic')[0].textContent).toBe('-2')
  })

  it('moves chord names and removes diagrams that no longer fit', () => {
    const source = mscx([
      `<FretDiagram><Harmony><root>15</root><name>m7</name></Harmony></FretDiagram>${chord('whole', note(67, 15))}`,
    ])
    const result = transposeMscx(source, UP_TONE)
    expect(values(result.xml, 'root')).toEqual(['17']) // A
    expect(values(result.xml, 'name')).toContain('m7')
    expect(descendants(parseXml(result.xml), 'FretDiagram')).toHaveLength(0)
    expect(result.warnings.join(' ')).toContain('diagrams')
  })

  it('refuses very old and unrelated files', () => {
    expect(() => transposeMscx(mscx([], '2.06'), UP_TONE)).toThrow(/old MuseScore/)
    expect(() => transposeMscx('<score-partwise/>', UP_TONE)).toThrow(/not a MuseScore/)
  })
})

describe('mscxToMusicXml', () => {
  it('beams eighth notes within each beat', () => {
    const eighth = chord('eighth', note(60, 14))
    const { xml } = mscxToMusicXml(mscx([eighth.repeat(8)]))
    expect(values(xml, 'beam')).toEqual(Array(4).fill(['begin', 'end']).flat())
  })

  it('times tuplets correctly', () => {
    const triplet = `<Tuplet><normalNotes>2</normalNotes><actualNotes>3</actualNotes></Tuplet>${chord('eighth', note(60, 14)).repeat(3)}<endTuplet/>`
    const { xml } = mscxToMusicXml(mscx([triplet]))
    expect(values(xml, 'duration')).toEqual(['160', '160', '160'])
    expect(values(xml, 'actual-notes')).toEqual(['3', '3', '3'])
  })

  it('carries a trill across', () => {
    const trill = '<Articulation><subtype>ornamentTrill</subtype></Articulation>'
    const result = mscxToMusicXml(mscx([chord('whole', note(60, 14), trill)]))
    expect(descendants(parseXml(result.xml), 'trill-mark')).toHaveLength(1)
    expect(result.warnings).toEqual([])
  })

  it('reports what it cannot carry over', () => {
    const { warnings } = mscxToMusicXml(
      mscx([`<Spanner type="HairPin"/>${chord('whole', note(60, 14), '<Arpeggio/>')}`]),
    )
    expect(warnings[0]).toContain('HairPin')
    expect(warnings[0]).toContain('Arpeggio')
  })

  it('escapes text from the file', () => {
    const lyric = '<Lyrics><text>a&lt;b&amp;c</text></Lyrics>'
    const { xml } = mscxToMusicXml(mscx([chord('whole', note(60, 14), lyric)]))
    expect(values(xml, 'text')).toEqual(['a<b&c'])
  })
})

/** Local-only: the example file is not in git. */
const EXAMPLE = new URL('../../../../music-sheets-examples/Jingle_Bell_Rock.mscz', import.meta.url)

describe.skipIf(!existsSync(EXAMPLE))('a real MuseScore 4 file', () => {
  const bytes = () => new Uint8Array(readFileSync(EXAMPLE))
  const mainScore = (data: Uint8Array) => {
    const files = unzipSync(data)
    return decodeText(files[Object.keys(files).find((n) => n.endsWith('.mscx'))!])
  }
  const sourcePitches = (mscxText: string) =>
    descendants(parseXml(mscxText), 'Note')
      .map((n) => Number(childText(n, 'pitch')))
      .sort((a, b) => a - b)
  const convertedPitches = (musicXml: string) =>
    descendants(parseXml(musicXml), 'pitch')
      .map((p) =>
        midiOf({
          step: childText(p, 'step') as Step,
          alter: Number(childText(p, 'alter') || 0),
          octave: Number(childText(p, 'octave')),
        }),
      )
      .sort((a, b) => a - b)

  /** Length of each voice in each bar, in quarter notes. */
  function barLengths(musicXml: string): number[] {
    return descendants(parseXml(musicXml), 'measure').flatMap((measure: Element) => {
      const lengths: number[] = []
      let position = 0
      for (const element of children(measure)) {
        if (element.tagName === 'backup') {
          lengths.push(position / 480)
          position -= Number(childText(element, 'duration'))
        } else if (element.tagName === 'forward') {
          position += Number(childText(element, 'duration'))
        } else if (element.tagName === 'note' && !child(element, 'chord')) {
          position += Number(childText(element, 'duration') || 0)
        }
      }
      lengths.push(position / 480)
      return lengths
    })
  }

  it('carries every note across with its pitch', () => {
    const score = loadDocument('x.mscz', bytes())
    expect(convertedPitches(score.musicXml)).toEqual(sourcePitches(mainScore(bytes())))
    expect(score.info).toMatchObject({ measures: 40, fifths: 1, parts: ['Piano'] })
  })

  it('keeps every voice at its original length', () => {
    // The piece is in 2/2, so a full bar lasts four quarter notes. In the original,
    // five second voices stop early (checked by hand against the .mscx).
    const lengths = barLengths(loadDocument('x.mscz', bytes()).musicXml)
    expect(lengths.filter((length) => length > 4)).toEqual([])
    expect(lengths.filter((length) => length < 4)).toEqual([2, 2, 3, 2, 2])
  })

  it('keeps lyrics, ties, grace notes, repeats and endings', () => {
    const xml = parseXml(loadDocument('x.mscz', bytes()).musicXml)
    const source = parseXml(mainScore(bytes()))
    const count = (doc: typeof xml, name: string) => descendants(doc, name).length
    expect(count(xml, 'lyric')).toBe(count(source, 'Lyrics'))
    expect(descendants(xml, 'tie')).toHaveLength(count(source, 'Tie') * 2)
    expect(count(xml, 'grace')).toBe(count(source, 'acciaccatura'))
    expect(count(xml, 'repeat')).toBe(2)
    expect(count(xml, 'ending')).toBe(4)
  })

  it('transposes the MuseScore file itself, changing only the music', () => {
    const score = loadDocument('x.mscz', bytes())
    const result = score.transpose(UP_TONE)
    const before = mainScore(bytes())
    const after = mainScore(result.museScore!.bytes)

    expect(sourcePitches(after)).toEqual(sourcePitches(before).map((p) => p + 2))
    expect(convertedPitches(result.musicXml)).toEqual(sourcePitches(after))
    expect(values(after, 'accidental')).toContain('3') // G major to A major

    // Every other archive entry is byte for byte the same.
    const original = unzipSync(bytes())
    const changed = unzipSync(result.museScore!.bytes)
    expect(Object.keys(changed).sort()).toEqual(Object.keys(original).sort())
    for (const name of Object.keys(original).filter((n) => !n.endsWith('.mscx'))) {
      expect(changed[name]).toEqual(original[name])
    }

    // Apart from pitch, spelling, accidentals, keys and stems, nothing moves.
    const musical = ['pitch', 'tpc', 'Accidental', 'KeySig', 'StemDirection']
    const others = (text: string) => {
      const counts: Record<string, number> = {}
      for (const e of Array.from(parseXml(text).getElementsByTagName('*'))) {
        if (musical.includes(e.tagName)) continue
        if (['subtype', 'accidental'].includes(e.tagName)) continue
        counts[e.tagName] = (counts[e.tagName] ?? 0) + 1
      }
      return counts
    }
    expect(others(after)).toEqual(others(before))
  })

  it('can be reopened after transposing', () => {
    const once = loadDocument('x.mscz', bytes()).transpose(UP_TONE)
    const reopened = loadDocument('y.mscz', once.museScore!.bytes)
    expect(reopened.info.fifths).toBe(3)
    expect(strToU8(reopened.musicXml).length).toBeGreaterThan(1000)
  })
})
