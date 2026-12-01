/** How MuseScore's XML (.mscx) is laid out, shared by the transposer and converter. */
import { isKeySignature, noteFromFifths, type Pitch } from '../transpose/interval'
import { child, childText, children, type Element } from '../musicxml/xml'

/** Ticks per quarter note in .mscx files (their <Division>). */
export const TPQ = 480

/** MuseScore's "tonal pitch class" is the circle of fifths shifted so C = 14. */
export const TPC_C = 14

export const GRACE_TAGS = [
  'acciaccatura',
  'appoggiatura',
  'grace4',
  'grace16',
  'grace32',
  'grace8after',
  'grace16after',
  'grace32after',
]

const TYPE_TICKS: Record<string, number> = {
  long: 16 * TPQ,
  breve: 8 * TPQ,
  whole: 4 * TPQ,
  half: 2 * TPQ,
  quarter: TPQ,
  eighth: TPQ / 2,
  '16th': TPQ / 4,
  '32nd': TPQ / 8,
  '64th': TPQ / 16,
  '128th': TPQ / 32,
}

export interface StaffSettings {
  percussion: boolean
  tablature: boolean
  /** Semitones from written pitch to sounding pitch, for transposing instruments. */
  chromatic: number
  diatonic: number
}

export interface PartModel {
  element: Element
  name: string
  staffIds: string[]
  settings: StaffSettings
  defaultClefs: (string | undefined)[]
}

export function readParts(score: Element): PartModel[] {
  return children(score, 'Part').map((part, index) => {
    const instrument = child(part, 'Instrument')
    const declared = children(part, 'Staff')
    const group = declared[0] && child(declared[0], 'StaffType')?.getAttribute('group')
    return {
      element: part,
      name:
        childText(part, 'trackName') ||
        (instrument && childText(instrument, 'longName')) ||
        `Part ${index + 1}`,
      staffIds: declared.map((s) => s.getAttribute('id') ?? ''),
      settings: {
        percussion:
          group === 'percussion' || (!!instrument && childText(instrument, 'useDrumset') === '1'),
        tablature: group === 'tablature',
        chromatic: Number((instrument && childText(instrument, 'transposeChromatic')) || 0),
        diatonic: Number((instrument && childText(instrument, 'transposeDiatonic')) || 0),
      },
      defaultClefs: declared.map((s) => childText(s, 'defaultClef')),
    }
  })
}

/** The key as written on the staff. Field names differ between MuseScore versions. */
export function writtenKey(keySig: Element): number | undefined {
  if (child(keySig, 'custom')) return undefined
  const value = Number(
    childText(keySig, 'actualKey') ??
      childText(keySig, 'accidental') ??
      childText(keySig, 'concertKey') ??
      '0',
  )
  return isKeySignature(value) ? value : undefined
}

export function spellTpc(tpc: number, midi: number): Pitch {
  const { step, alter } = noteFromFifths(tpc - TPC_C)
  // Subtract the alteration first: B sharp 3 sounds like C4 but is octave 3.
  return { step, alter, octave: Math.floor((midi - alter) / 12) - 1 }
}

/** The ranges MuseScore itself uses, for numbers read from untrusted files. */
export const isMidiPitch = (value: number) => Number.isInteger(value) && value >= 0 && value <= 127
export const isTpc = (value: number) => Number.isInteger(value) && value >= -1 && value <= 33

/** Dots on a note. Capped, because each one is written out in the MusicXML. */
export function readDots(element: Element): number {
  const dots = Math.trunc(Number(childText(element, 'dots') || 0))
  return dots > 0 ? Math.min(dots, 4) : 0
}

export interface TimedElement {
  element: Element
  onset: number
  /** Zero for grace notes and for anything that is not a chord or rest. */
  duration: number
  tuplets: { actual: number; normal: number; element: Element }[]
  tupletStarts: number
  tupletStops: number
}

export function isGrace(chord: Element): boolean {
  return children(chord).some((c) => GRACE_TAGS.includes(c.tagName))
}

/** Walk one <voice>, working out when each element happens within the bar. */
export function walkVoice(voice: Element, barTicks: number): TimedElement[] {
  const out: TimedElement[] = []
  const tuplets: TimedElement['tuplets'] = []
  let position = 0
  let starting = 0

  for (const element of children(voice)) {
    const tag = element.tagName
    if (tag === 'Tuplet') {
      tuplets.push({
        actual: Number(childText(element, 'actualNotes') || 3),
        normal: Number(childText(element, 'normalNotes') || 2),
        element,
      })
      starting += 1
      continue
    }
    if (tag === 'endTuplet') {
      tuplets.pop()
      if (out.length) out[out.length - 1].tupletStops += 1
      continue
    }
    if (tag === 'location') {
      const [n, d] = (childText(element, 'fractions') ?? '0/1').split('/').map(Number)
      position += (n / d) * 4 * TPQ
      continue
    }

    const timed = tag === 'Chord' || tag === 'Rest'
    let duration = 0
    if (timed && !(tag === 'Chord' && isGrace(element))) {
      const type = childText(element, 'durationType') ?? 'quarter'
      const dots = readDots(element)
      duration = type === 'measure' ? barTicks : TYPE_TICKS[type] ?? TPQ
      duration *= 2 - 1 / 2 ** dots
      for (const t of tuplets) duration *= t.normal / t.actual
      duration = Math.round(duration)
    }
    out.push({
      element,
      onset: position,
      duration,
      tuplets: [...tuplets],
      tupletStarts: timed ? starting : 0,
      tupletStops: 0,
    })
    if (timed) starting = 0
    position += duration
  }
  return out
}

export interface Bar {
  element: Element
  ticks: number
  timeSignature: { beats: number; beatType: number }
}

/** The bars of a staff with the time signature and length in force for each. */
export function readBars(staff: Element): Bar[] {
  let time = { beats: 4, beatType: 4 }
  return children(staff, 'Measure').map((element) => {
    const signature = children(element, 'voice')
      .flatMap((v) => children(v, 'TimeSig'))
      .at(0)
    if (signature) {
      time = {
        beats: Number(childText(signature, 'sigN') || 4),
        beatType: Number(childText(signature, 'sigD') || 4),
      }
    }
    // Pickup and irregular bars state their true length in the "len" attribute.
    const irregular = element.getAttribute('len')
    const [n, d] = irregular ? irregular.split('/').map(Number) : [time.beats, time.beatType]
    return { element, ticks: Math.round((n / d) * 4 * TPQ), timeSignature: time }
  })
}
