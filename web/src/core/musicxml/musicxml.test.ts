import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { intervalForKeys, midiOf, type Step } from '../transpose/interval'
import { readScoreInfo } from './info'
import { loadMusicXml } from './load'
import { keyAlter } from '../transpose/accidentals'
import { transposeMusicXml } from './transpose'
import { child, childText, children, descendants, parseXml } from './xml'

const score = (measures: string[], fifths = 0) => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Test</work-title></work>
  <part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list>
  <part id="P1">
    ${measures
      .map(
        (body, i) => `<measure number="${i + 1}">${
          i === 0
            ? `<attributes><divisions>1</divisions><key><fifths>${fifths}</fifths></key></attributes>`
            : ''
        }${body}</measure>`,
      )
      .join('')}
  </part>
</score-partwise>`

function note(
  spelled: string,
  extra: { accidental?: string; tie?: 'start' | 'stop'; chord?: boolean; stem?: string } = {},
) {
  const [, step, sign, octave] = /^([A-G])([#b]?)(\d)$/.exec(spelled)!
  const alter = sign === '#' ? 1 : sign === 'b' ? -1 : 0
  return `<note>${extra.chord ? '<chord/>' : ''}<pitch><step>${step}</step>${
    alter ? `<alter>${alter}</alter>` : ''
  }<octave>${octave}</octave></pitch><duration>1</duration>${
    extra.tie ? `<tie type="${extra.tie}"/>` : ''
  }<voice>1</voice><type>quarter</type>${
    extra.accidental ? `<accidental>${extra.accidental}</accidental>` : ''
  }${extra.stem ? `<stem>${extra.stem}</stem>` : ''}</note>`
}

/** Each note as "name:printedAccidental". */
function read(xml: string): string[] {
  return descendants(parseXml(xml), 'note').map((n) => {
    const pitch = child(n, 'pitch')!
    const alter = Number(childText(pitch, 'alter') || 0)
    const sign = ['bb', 'b', '', '#', '##'][alter + 2]
    const shown = childText(n, 'accidental')
    return `${childText(pitch, 'step')}${sign}${childText(pitch, 'octave')}${shown ? `:${shown}` : ''}`
  })
}

const fifthsIn = (xml: string) =>
  descendants(parseXml(xml), 'fifths').map((f) => Number(f.textContent))

const UP_TONE = { steps: 1, semitones: 2 }
const UP_MINOR_THIRD = { steps: 2, semitones: 3 }

describe('keyAlter', () => {
  it('knows which notes a key signature alters', () => {
    expect(keyAlter(1, 'F')).toBe(1)
    expect(keyAlter(1, 'C')).toBe(0)
    expect(keyAlter(-2, 'B')).toBe(-1)
    expect(keyAlter(-2, 'E')).toBe(-1)
    expect(keyAlter(-2, 'A')).toBe(0)
    expect(keyAlter(7, 'B')).toBe(1)
    expect(keyAlter(-7, 'F')).toBe(-1)
  })
})

describe('transposeMusicXml', () => {
  it('moves the key and the notes without adding needless accidentals', () => {
    const { xml } = transposeMusicXml(score([note('C4') + note('E4') + note('B4')]), UP_TONE)
    expect(fifthsIn(xml)).toEqual([2])
    // F sharp and C sharp come from the new key signature.
    expect(read(xml)).toEqual(['D4', 'F#4', 'C#5'])
  })

  it('turns a sharp in G into a natural in B flat where required', () => {
    // In G major, C sharp up a minor third is E natural against B flat major's E flat.
    const source = score([note('C#4', { accidental: 'sharp' }) + note('C#4')], 1)
    const { xml } = transposeMusicXml(source, UP_MINOR_THIRD)
    expect(fifthsIn(xml)).toEqual([-2])
    expect(read(xml)).toEqual(['E4:natural', 'E4'])
  })

  it('resets accidentals at the barline', () => {
    const source = score([note('F#4', { accidental: 'sharp' }), note('F4')])
    const { xml } = transposeMusicXml(source, UP_TONE)
    expect(read(xml)).toEqual(['G#4:sharp', 'G4'])
  })

  it('keeps a courtesy accidental', () => {
    const source = score([note('F#4', { accidental: 'sharp' }), note('F4', { accidental: 'natural' })])
    const { xml } = transposeMusicXml(source, UP_TONE)
    expect(read(xml)).toEqual(['G#4:sharp', 'G4:natural'])
  })

  it('does not repeat an accidental on a note tied over a barline', () => {
    const source = score([
      note('F#4', { accidental: 'sharp', tie: 'start' }),
      note('F#4', { tie: 'stop' }),
    ])
    const { xml } = transposeMusicXml(source, UP_TONE)
    expect(read(xml)).toEqual(['G#4:sharp', 'G#4'])
  })

  it('follows a key change in the middle of the piece', () => {
    const source = score([
      note('C4'),
      `<attributes><key><fifths>-3</fifths></key></attributes>${note('Eb4')}`,
    ])
    const { xml } = transposeMusicXml(source, UP_TONE)
    expect(fifthsIn(xml)).toEqual([2, -1])
    expect(read(xml)).toEqual(['D4', 'F4'])
  })

  it('respells a section that would need more than seven sharps', () => {
    const source = score([note('E4') + note('G#4')], 4)
    const { xml } = transposeMusicXml(source, { steps: 2, semitones: 4 })
    expect(fifthsIn(xml)).toEqual([-4])
    expect(read(xml)).toEqual(['Ab4', 'C5'])
  })

  it('transposes chord roots and bass notes and drops stale diagrams', () => {
    const harmony = `<harmony><root><root-step>G</root-step></root><kind>major</kind>
      <bass><bass-step>F</bass-step></bass><frame><frame-strings>6</frame-strings></frame></harmony>`
    const result = transposeMusicXml(score([harmony + note('G4')]), UP_MINOR_THIRD)
    const out = parseXml(result.xml)
    expect(descendants(out, 'root-step')[0].textContent).toBe('B')
    expect(descendants(out, 'root-alter')[0].textContent).toBe('-1')
    expect(descendants(out, 'bass-step')[0].textContent).toBe('A')
    expect(descendants(out, 'bass-alter')[0].textContent).toBe('-1')
    expect(descendants(out, 'frame')).toHaveLength(0)
    expect(result.warnings.join(' ')).toContain('diagrams')
  })

  it('lets the renderer choose stem directions for a single voice', () => {
    const { xml } = transposeMusicXml(score([note('C4', { stem: 'up' })]), UP_TONE)
    expect(descendants(parseXml(xml), 'stem')).toHaveLength(0)
  })

  it('keeps <accidental> in the order the format requires', () => {
    const source = score([note('F#4', { accidental: 'sharp', stem: 'none' }) + note('F4')])
    const { xml } = transposeMusicXml(source, UP_TONE)
    const second = descendants(parseXml(xml), 'note')[1]
    expect(children(second).map((c) => c.tagName)).toEqual([
      'pitch', 'duration', 'voice', 'type', 'accidental',
    ])
  })

  it('returns the original untouched for a unison', () => {
    const source = score([note('C4', { stem: 'up' })])
    expect(transposeMusicXml(source, { steps: 0, semitones: 0 }).xml).toBe(source)
  })

  it('sounds exactly the requested distance away, for every pair of keys', () => {
    const source = score(
      [['C', 'D', 'E', 'F', 'G', 'A', 'B'].map((s) => note(`${s}4`) + note(`${s}#4`)).join('')],
      0,
    )
    const midis = (xml: string) =>
      descendants(parseXml(xml), 'pitch').map((p) =>
        midiOf({
          step: childText(p, 'step') as Step,
          alter: Number(childText(p, 'alter') || 0),
          octave: Number(childText(p, 'octave')),
        }),
      )
    for (let to = -7; to <= 7; to++) {
      const interval = intervalForKeys(0, to, 'up')
      const out = transposeMusicXml(source, interval).xml
      expect(midis(out)).toEqual(midis(source).map((m) => m + interval.semitones))
    }
  })

  it('rejects files that are not scores', () => {
    expect(() => transposeMusicXml('<html></html>', UP_TONE)).toThrow(/not a MusicXML/)
    expect(() => transposeMusicXml('not xml <', UP_TONE)).toThrow()
  })

  it('rejects entity declarations', () => {
    const bomb = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><score-partwise/>'
    expect(() => transposeMusicXml(bomb, UP_TONE)).toThrow(/entities/)
  })
})

describe('loading and info', () => {
  it('reads a compressed .mxl file', () => {
    const container =
      '<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'
    const zip = zipSync({
      'META-INF/container.xml': strToU8(container),
      'score.xml': strToU8(score([note('C4')], 2)),
    })
    const info = readScoreInfo(loadMusicXml('song.mxl', zip))
    expect(info).toMatchObject({ title: 'Test', parts: ['Voice'], measures: 1, fifths: 2 })
  })

  it('reads UTF-16 and relabels it, so the saved UTF-8 file stays valid', () => {
    const text = score([note('C4')]).replace('UTF-8', 'UTF-16')
    const bytes = new Uint8Array(2 + text.length * 2)
    bytes.set([0xff, 0xfe])
    for (let i = 0; i < text.length; i++) {
      bytes[2 + i * 2] = text.charCodeAt(i) & 0xff
      bytes[3 + i * 2] = text.charCodeAt(i) >> 8
    }
    const xml = loadMusicXml('a.musicxml', bytes)
    expect(xml).toContain('encoding="UTF-8"')
    expect(readScoreInfo(xml).title).toBe('Test')
  })

  it('honours a declared Latin-1 encoding', () => {
    const text = score([note('C4')])
      .replace('UTF-8', 'ISO-8859-1')
      .replace('>Test<', '>Étude<')
    const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0))
    expect(readScoreInfo(loadMusicXml('a.xml', bytes)).title).toBe('Étude')
  })

  it('explains why other formats are refused', () => {
    expect(() => loadMusicXml('a.pdf', strToU8('%PDF'))).toThrow(/PDF support is not ready/)
    expect(() => loadMusicXml('a.exe', strToU8('MZ'))).toThrow(/Unsupported/)
  })
})
