/**
 * Transpose a partwise MusicXML score in place, touching only keys, pitches,
 * visible accidentals and chord symbols. Everything else is preserved.
 */
import {
  STEPS,
  intervalInKey,
  isAlter,
  isKeySignature,
  isOctave,
  noteFifths,
  noteFromFifths,
  transposeKey,
  transposeNoteName,
  transposePitch,
  type Interval,
  type Pitch,
  type Step,
} from '../transpose/interval'
import { accidentalTracker } from '../transpose/accidentals'
import {
  ScoreError,
  child,
  childText,
  children,
  descendants,
  insertBefore,
  parseXml,
  remove,
  serializeXml,
  setChildText,
  type Document,
  type Element,
} from './xml'

export interface TransposeResult {
  xml: string
  warnings: string[]
}

const ACCIDENTAL_NAMES: Record<number, string> = {
  [-2]: 'flat-flat',
  [-1]: 'flat',
  0: 'natural',
  1: 'sharp',
  2: 'double-sharp',
}
/** Elements that must come after <accidental> inside <note>. */
const AFTER_ACCIDENTAL = [
  'time-modification',
  'stem',
  'notehead',
  'notehead-text',
  'staff',
  'beam',
  'notations',
  'lyric',
  'play',
  'listen',
]
export function parseScore(xml: string): Document {
  const doc = parseXml(xml)
  const root = doc.documentElement!.tagName
  if (root === 'score-timewise') {
    throw new ScoreError('"Timewise" MusicXML is not supported. Export it as "partwise".')
  }
  if (root !== 'score-partwise') {
    throw new ScoreError('This is not a MusicXML score.')
  }
  return doc
}

export function transposeMusicXml(xml: string, interval: Interval): TransposeResult {
  const doc = parseScore(xml)
  if (interval.steps === 0 && interval.semitones === 0) return { xml, warnings: [] }

  const warnings = new Set<string>()
  for (const part of children(doc.documentElement!, 'part')) {
    transposePart(part, interval, warnings)
  }
  return { xml: serializeXml(doc), warnings: [...warnings] }
}

/** Keys in force, by staff number. Staff 0 holds the key shared by all staves. */
type Keys = Map<number, number>

const keyFor = (keys: Keys, staff: number) => keys.get(staff) ?? keys.get(0) ?? 0

interface TimedNote {
  element: Element
  onset: number
  order: number
  staff: number
  key: number
}

function transposePart(part: Element, interval: Interval, warnings: Set<string>): void {
  const keys: Keys = new Map()

  if (descendants(part, 'sign').some((s) => s.textContent?.trim() === 'TAB')) {
    warnings.add('Tablature fret numbers are not updated. Check the tab staff before using it.')
  }

  for (const measure of children(part, 'measure')) {
    const startKeys: Keys = new Map(keys)
    const midMeasureKeys: { onset: number; staff: number; key: number }[] = []
    const notes: TimedNote[] = []
    let position = 0
    let previousOnset = 0

    for (const element of children(measure)) {
      switch (element.tagName) {
        case 'attributes':
          for (const key of children(element, 'key')) {
            const staff = Number(key.getAttribute('number') || 0)
            const source = transposeKeyElement(key, interval, warnings)
            if (source === undefined) continue
            if (staff === 0) keys.clear()
            keys.set(staff, source)
            midMeasureKeys.push({ onset: position, staff, key: source })
          }
          break
        case 'backup':
          position -= Number(childText(element, 'duration') || 0)
          break
        case 'forward':
          position += Number(childText(element, 'duration') || 0)
          break
        case 'harmony':
          transposeHarmony(
            element,
            interval,
            keyFor(keys, Number(childText(element, 'staff') || 1)),
            warnings,
          )
          break
        case 'note': {
          const staff = Number(childText(element, 'staff') || 1)
          const isChordTone = !!child(element, 'chord')
          const onset = isChordTone ? previousOnset : position
          notes.push({ element, onset, order: notes.length, staff, key: keyFor(keys, staff) })
          if (!isChordTone) {
            previousOnset = position
            position += Number(childText(element, 'duration') || 0)
          }
          break
        }
      }
    }

    transposeMeasureNotes(notes, startKeys, midMeasureKeys, interval, warnings)
    releaseStems(notes)
  }
}

/** Rewrites one <key>. Returns the key signature it had before, if readable. */
function transposeKeyElement(
  key: Element,
  interval: Interval,
  warnings: Set<string>,
): number | undefined {
  const text = childText(key, 'fifths')
  if (text === undefined || !isKeySignature(Number(text))) {
    warnings.add('A custom key signature was left unchanged. Check those bars.')
    return undefined
  }
  const source = Number(text)
  setChildText(key, 'fifths', String(transposeKey(source, interval)))

  const cancel = child(key, 'cancel')
  if (cancel && isKeySignature(Number(cancel.textContent))) {
    const cancelled = Number(cancel.textContent)
    cancel.textContent = String(transposeKey(cancelled, interval))
  }
  return source
}

/** Pitches are straightforward; the printed accidentals depend on the whole bar. */
function transposeMeasureNotes(
  notes: TimedNote[],
  startKeys: Keys,
  keyChanges: { onset: number; staff: number; key: number }[],
  interval: Interval,
  warnings: Set<string>,
): void {
  const shouldPrint = accidentalTracker(interval)
  const activeKeys: Keys = new Map(startKeys)
  const ordered = [...notes].sort((a, b) => a.onset - b.onset || a.order - b.order)

  for (const note of ordered) {
    const pitch = child(note.element, 'pitch')
    if (!pitch) continue // rests and unpitched percussion

    const step = childText(pitch, 'step') as Step
    const octave = Number(childText(pitch, 'octave'))
    if (!STEPS.includes(step) || !isOctave(octave)) {
      warnings.add('A note with an unreadable pitch was left unchanged.')
      continue
    }
    const rawAlter = Number(childText(pitch, 'alter') || 0)
    if (!Number.isInteger(rawAlter)) {
      warnings.add('Microtones are not supported and were left unchanged.')
      continue
    }
    if (!isAlter(rawAlter)) {
      warnings.add('A note with an unreadable pitch was left unchanged.')
      continue
    }

    for (const change of keyChanges.filter((c) => c.onset <= note.onset)) {
      if (change.staff === 0) activeKeys.clear()
      activeKeys.set(change.staff, change.key)
    }

    const source: Pitch = { step, alter: rawAlter, octave }
    const target = transposePitch(source, intervalInKey(interval, note.key))
    setChildText(pitch, 'step', target.step)
    if (target.alter === 0) {
      const alter = child(pitch, 'alter')
      if (alter) remove(alter)
    } else {
      setChildText(pitch, 'alter', String(target.alter), ['octave'])
    }
    setChildText(pitch, 'octave', String(target.octave))

    const printed = child(note.element, 'accidental')
    const print = shouldPrint({
      staff: note.staff,
      source,
      target,
      sourceKey: keyFor(activeKeys, note.staff),
      printed: !!printed,
      tiedFromPrevious: children(note.element, 'tie').some(
        (t) => t.getAttribute('type') === 'stop',
      ),
    })

    if (print) {
      let accidental = printed
      if (!accidental) {
        accidental = note.element.ownerDocument!.createElement('accidental')
        insertBefore(note.element, accidental, AFTER_ACCIDENTAL)
      }
      accidental.textContent = ACCIDENTAL_NAMES[target.alter]
    } else if (printed) {
      remove(printed)
    }
  }
}

/**
 * Stem directions depend on pitch, so drop them and let the renderer choose.
 * With several voices on one staff the direction tells voices apart: keep it.
 */
function releaseStems(notes: TimedNote[]): void {
  const voices = new Map<number, Set<string>>()
  for (const note of notes) {
    if (!voices.has(note.staff)) voices.set(note.staff, new Set())
    voices.get(note.staff)!.add(childText(note.element, 'voice') ?? '1')
  }
  for (const note of notes) {
    if (voices.get(note.staff)!.size > 1 || !child(note.element, 'pitch')) continue
    const stem = child(note.element, 'stem')
    const direction = stem?.textContent?.trim()
    if (stem && (direction === 'up' || direction === 'down')) remove(stem)
  }
}

function transposeHarmony(
  harmony: Element,
  interval: Interval,
  key: number,
  warnings: Set<string>,
): void {
  const local = intervalInKey(interval, key)
  for (const [container, prefix] of [
    ['root', 'root'],
    ['bass', 'bass'],
  ]) {
    for (const element of children(harmony, container)) {
      const stepElement = child(element, `${prefix}-step`)
      const step = stepElement?.textContent?.trim() as Step
      if (!stepElement || !STEPS.includes(step)) continue
      const alter = Number(childText(element, `${prefix}-alter`) || 0)
      if (!isAlter(alter)) continue
      let next = transposeNoteName(step, alter, local)
      // Chord names with double sharps or flats are hard to read: simplify.
      if (Math.abs(next.alter) > 1) {
        const fifths = noteFifths(next.step, next.alter)
        next = noteFromFifths(fifths - 12 * Math.sign(next.alter))
      }
      stepElement.textContent = next.step
      stepElement.removeAttribute('text')
      const alterElement = child(element, `${prefix}-alter`)
      if (next.alter !== 0) {
        setChildText(element, `${prefix}-alter`, String(next.alter))
      } else if (alterElement) {
        remove(alterElement)
      }
    }
  }
  for (const frame of children(harmony, 'frame')) {
    remove(frame)
    warnings.add('Guitar chord diagrams were removed because their fingering no longer matches.')
  }
}
