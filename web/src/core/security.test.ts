/** Hostile files must be refused or neutralised, never freeze or corrupt anything. */
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { loadDocument } from './document'
import { mscxToMusicXml } from './mscx/toMusicXml'
import { loadMusicXml } from './musicxml/load'

const musicXml = (fifths: string, pitch: string, harmonyAlter = '0') => `<?xml version="1.0"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list>
  <part id="P1"><measure number="1">
    <attributes><divisions>1</divisions><key><fifths>${fifths}</fifths></key></attributes>
    <harmony><root><root-step>C</root-step><root-alter>${harmonyAlter}</root-alter></root></harmony>
    <note><pitch>${pitch}</pitch><duration>1</duration></note>
  </measure></part>
</score-partwise>`

const C4 = '<step>C</step><octave>4</octave>'
const up = { steps: 1, semitones: 2 }
const open = (xml: string) => loadDocument('a.musicxml', strToU8(xml))

describe('absurd numbers', () => {
  it.each(['1e999', '-1e999', '1e300', 'abc', '2.5'])('ignores the key signature %s', (value) => {
    const score = open(musicXml(value, C4))
    expect(score.info.fifths).toBe(0)
    expect(score.transpose(up).warnings.join()).toContain('key signature')
  })

  it.each([
    '<step>C</step><octave>1e300</octave>',
    '<step>C</step><alter>1000000000000</alter><octave>4</octave>',
  ])('leaves an impossible pitch unchanged: %s', (pitch) => {
    expect(open(musicXml('0', pitch)).transpose(up).warnings.join()).toContain('unreadable pitch')
  })

  it('skips a chord symbol with an impossible alteration', () => {
    const result = open(musicXml('0', C4, '1000000000000')).transpose(up)
    expect(result.musicXml).toContain('<root-step>C</root-step>')
  })
})

const mscx = (chord: string, key = '0') => `<museScore version="4.20"><Score>
  <Part><Staff id="1"/><trackName>Piano</trackName></Part>
  <Staff id="1"><Measure><voice><KeySig><concertKey>${key}</concertKey></KeySig>
    <Chord>${chord}</Chord></voice></Measure></Staff>
</Score></museScore>`

const quarter = (note: string) => `<durationType>quarter</durationType><Note>${note}</Note>`
const middleC = '<pitch>60</pitch><tpc>14</tpc>'

describe('absurd numbers in MuseScore files', () => {
  it.each([
    [quarter('<pitch>1e300</pitch><tpc>14</tpc>'), '0'],
    [quarter('<pitch>60</pitch><tpc>1000000000000</tpc>'), '0'],
    [quarter(middleC), '1e999'],
  ])('finishes quickly (%#)', (chord, key) => {
    // Either a refusal or a warning is fine. Hanging is not.
    try {
      loadDocument('a.mscx', strToU8(mscx(chord, key))).transpose(up)
    } catch (error) {
      expect(error).toBeInstanceOf(Error)
    }
  })
})

describe('absurd note dots', () => {
  it('writes only a few of them', () => {
    const { xml } = mscxToMusicXml(mscx(`<dots>100000000</dots>${quarter(middleC)}`))
    expect(xml.match(/<dot\/>/g)!.length).toBeLessThanOrEqual(4)
  })
})

describe('text copied into generated MusicXML', () => {
  const payload = '&lt;/type&gt;&lt;injected/&gt;'

  it('escapes the note duration name', () => {
    const { xml } = mscxToMusicXml(mscx(`<durationType>${payload}</durationType><Note>${middleC}</Note>`))
    expect(xml).not.toContain('<injected/>')
  })

  it('escapes the lyric syllable type', () => {
    const lyric = `<Lyrics><syllabic>${payload}</syllabic><text>la</text></Lyrics>`
    const { xml } = mscxToMusicXml(mscx(lyric + quarter(middleC)))
    expect(xml).not.toContain('<injected/>')
  })
})

/**
 * A small zip whose directory lists one uncompressed entry `copies` times, each
 * claiming to unpack to nothing.
 */
function overlappingZip(size: number, copies: number): Uint8Array {
  const zip = zipSync({ 'a.xml': new Uint8Array(size) }, { level: 0 })
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const end = zip.length - 22
  const start = view.getUint32(end + 16, true)
  const record = zip.slice(start, end)
  new DataView(record.buffer).setUint32(24, 0, true) // declared unpacked size

  const out = new Uint8Array(start + record.length * copies + 22)
  out.set(zip.subarray(0, start))
  for (let i = 0; i < copies; i++) out.set(record, start + record.length * i)
  out.set(zip.subarray(end), out.length - 22)
  const tail = new DataView(out.buffer, out.length - 22)
  tail.setUint16(8, copies, true)
  tail.setUint16(10, copies, true)
  tail.setUint32(12, record.length * copies, true)
  return out
}

describe('zip bombs', () => {
  it.each(['a.mxl', 'a.mscz'])('counts the bytes %s entries really copy', (name) => {
    const zip = overlappingZip(1024 * 1024, 60)
    expect(zip.length).toBeLessThan(2 * 1024 * 1024)
    expect(() => loadDocument(name, zip)).toThrow('too much data')
  })

  it('refuses an archive with a huge number of entries', () => {
    const files = Object.fromEntries(
      Array.from({ length: 1500 }, (_, i) => [`${i}.xml`, strToU8('<a/>')]),
    )
    expect(() => loadMusicXml('a.mxl', zipSync(files))).toThrow('too many files')
  })
})
