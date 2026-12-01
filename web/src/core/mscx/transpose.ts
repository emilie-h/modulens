/**
 * Transpose MuseScore XML in place. Only pitches, spellings, printed accidentals,
 * key signatures and chord names change; layout and styling stay as they were.
 */
import { accidentalTracker } from '../transpose/accidentals'
import {
  fifthsOf,
  intervalInKey,
  isKeySignature,
  midiOf,
  noteFifths,
  transposeKey,
  transposePitch,
  type Interval,
} from '../transpose/interval'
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
  type Element,
} from '../musicxml/xml'
import {
  TPC_C,
  isMidiPitch,
  isTpc,
  readBars,
  readParts,
  spellTpc,
  walkVoice,
  writtenKey,
  type StaffSettings,
  type TimedElement,
} from './model'

const KEY_FIELDS = ['concertKey', 'actualKey', 'accidental']
const SUBTYPES: Record<number, string> = {
  [-2]: 'accidentalDoubleFlat',
  [-1]: 'accidentalFlat',
  0: 'accidentalNatural',
  1: 'accidentalSharp',
  2: 'accidentalDoubleSharp',
}

export function parseMscx(xml: string) {
  const doc = parseXml(xml)
  const root = doc.documentElement!
  if (root.tagName !== 'museScore' || !child(root, 'Score')) {
    throw new ScoreError('This is not a MuseScore score.')
  }
  const version = Number(root.getAttribute('version') || 0)
  if (version < 3) {
    throw new ScoreError(
      'This file was saved by an old MuseScore version (before 3.0). Save it again with a newer one.',
    )
  }
  return { doc, root, version, score: child(root, 'Score')! }
}

export function transposeMscx(xml: string, interval: Interval) {
  const { doc, version, score } = parseMscx(xml)
  if (interval.steps === 0 && interval.semitones === 0) return { xml, warnings: [] as string[] }

  const warnings = new Set<string>()
  // Linked parts can be stored as <Score> elements nested inside the main one.
  for (const each of [score, ...descendants(score, 'Score')]) {
    transposeScore(each, interval, version, warnings)
  }
  return { xml: serializeXml(doc), warnings: [...warnings] }
}

function transposeScore(score: Element, interval: Interval, version: number, warnings: Set<string>) {
  const settings = new Map<string, StaffSettings>()
  for (const part of readParts(score)) {
    for (const id of part.staffIds) settings.set(id, part.settings)
  }
  for (const staff of children(score, 'Staff')) {
    const setting = settings.get(staff.getAttribute('id') ?? '')
    if (setting?.percussion) continue
    if (setting?.tablature) {
      warnings.add('Tablature fret numbers are not updated. Check the tab staff before using it.')
    }
    transposeStaff(staff, setting, interval, version, warnings)
  }
}

function transposeStaff(
  staff: Element,
  setting: StaffSettings | undefined,
  interval: Interval,
  version: number,
  warnings: Set<string>,
) {
  const bars = readBars(staff)
  let key = 0

  bars.forEach((bar, index) => {
    const voices = children(bar.element, 'voice').map((v) => walkVoice(v, bar.ticks))
    const events = voices
      .flatMap((v, voice) => v.map((event, order) => ({ ...event, voice, order })))
      .sort((a, b) => a.onset - b.onset || a.voice - b.voice || a.order - b.order)

    // MuseScore leaves out the key signature of C, so one may need to be added.
    if (index === 0 && !events.some((e) => e.element.tagName === 'KeySig' && e.onset === 0)) {
      addKeySignature(bar.element, transposeKey(0, interval), version)
    }

    const shouldPrint = accidentalTracker(interval)
    for (const event of events) {
      const { element } = event
      if (element.tagName === 'KeySig') {
        const source = writtenKey(element)
        if (source === undefined) {
          warnings.add('A custom key signature was left unchanged. Check those bars.')
        } else {
          key = source
          transposeKeySignature(element, interval, version)
        }
      } else if (element.tagName === 'Harmony') {
        transposeHarmony(element, interval, key)
      } else if (element.tagName === 'FretDiagram') {
        removeDiagram(element, interval, key, warnings)
      } else if (element.tagName === 'Chord') {
        for (const note of children(element, 'Note')) {
          transposeNote(note, setting, interval, key, shouldPrint, warnings)
        }
      }
    }
    releaseStems(voices)
  })
}

function transposeKeySignature(keySig: Element, interval: Interval, version: number) {
  const present = KEY_FIELDS.filter((name) => child(keySig, name))
  for (const name of present) {
    const value = Number(childText(keySig, name))
    if (!isKeySignature(value)) continue
    setChildText(keySig, name, String(transposeKey(value, interval)))
  }
  if (present.length === 0) {
    setChildText(keySig, keyField(version), String(transposeKey(0, interval)))
  }
}

const keyField = (version: number) => (version >= 4.1 ? 'concertKey' : 'accidental')

function addKeySignature(measure: Element, fifths: number, version: number) {
  if (fifths === 0) return
  const doc = measure.ownerDocument!
  let voice = child(measure, 'voice')
  if (!voice) {
    voice = doc.createElement('voice')
    measure.appendChild(voice)
  }
  const keySig = doc.createElement('KeySig')
  setChildText(keySig, keyField(version), String(fifths))
  const next = children(voice).find((c) => c.tagName !== 'Clef')
  if (next) voice.insertBefore(keySig, next)
  else voice.appendChild(keySig)
}

function transposeNote(
  note: Element,
  setting: StaffSettings | undefined,
  interval: Interval,
  key: number,
  shouldPrint: ReturnType<typeof accidentalTracker>,
  warnings: Set<string>,
) {
  const pitchText = childText(note, 'pitch')
  const tpcText = childText(note, 'tpc')
  const tpc2Text = childText(note, 'tpc2')
  if (
    !isMidiPitch(Number(pitchText ?? NaN)) ||
    !isTpc(Number(tpcText ?? NaN)) ||
    (tpc2Text !== undefined && !isTpc(Number(tpc2Text)))
  ) {
    warnings.add('A note with an unreadable pitch was left unchanged.')
    return
  }
  const local = intervalInKey(interval, key)
  const midi = Number(pitchText)
  const tpc = Number(tpcText)
  const sounding = spellTpc(tpc, midi)
  const moved = transposePitch(sounding, local)
  setChildText(note, 'pitch', String(midiOf(moved)))
  setChildText(note, 'tpc', String(noteFifths(moved.step, moved.alter) + TPC_C))

  // Transposing instruments also store the written spelling.
  const chromatic = tpc2Text === undefined ? 0 : (setting?.chromatic ?? 0)
  const written =
    tpc2Text === undefined ? sounding : spellTpc(Number(tpc2Text), midi - chromatic)
  const writtenMoved = transposePitch(written, local)
  if (tpc2Text !== undefined) {
    setChildText(
      note,
      'tpc2',
      String(noteFifths(writtenMoved.step, writtenMoved.alter) + TPC_C),
    )
  }

  const printed = child(note, 'Accidental')
  const subtype = printed && childText(printed, 'subtype')
  if (subtype && !Object.values(SUBTYPES).includes(subtype)) {
    warnings.add('Special (microtonal or bracketed) accidentals were left unchanged.')
    return
  }
  const print = shouldPrint({
    staff: 1,
    source: written,
    target: writtenMoved,
    sourceKey: key,
    printed: !!printed,
    tiedFromPrevious: children(note, 'Spanner').some(
      (s) => s.getAttribute('type') === 'Tie' && !!child(s, 'prev'),
    ),
  })
  if (print) {
    let accidental = printed
    if (!accidental) {
      accidental = note.ownerDocument!.createElement('Accidental')
      insertBefore(note, accidental, ['Spanner', 'pitch'])
    }
    setChildText(accidental, 'subtype', SUBTYPES[writtenMoved.alter])
  } else if (printed) {
    remove(printed)
  }
}

/** Chord names store their root and bass as tonal pitch classes. */
function transposeHarmony(harmony: Element, interval: Interval, key: number) {
  const shift = fifthsOf(intervalInKey(interval, key))
  for (const name of ['root', 'base', 'bass']) {
    for (const element of descendants(harmony, name)) {
      const value = Number(element.textContent)
      if (!isTpc(value)) continue
      let next = value + shift
      // Avoid chord names with double sharps or flats (outside F flat..B sharp).
      if (next < 6) next += 12
      if (next > 26) next -= 12
      element.textContent = String(next)
    }
  }
}

function removeDiagram(
  diagram: Element,
  interval: Interval,
  key: number,
  warnings: Set<string>,
) {
  // Keep any chord name attached to the diagram.
  for (const harmony of children(diagram, 'Harmony')) {
    transposeHarmony(harmony, interval, key)
    diagram.parentNode!.insertBefore(harmony, diagram)
  }
  remove(diagram)
  warnings.add('Guitar chord diagrams were removed because their fingering no longer matches.')
}

/** With one voice, let MuseScore choose stem directions for the new pitches. */
function releaseStems(voices: TimedElement[][]) {
  if (voices.filter((v) => v.some((e) => e.element.tagName === 'Chord')).length > 1) return
  for (const event of voices.flat()) {
    if (event.element.tagName !== 'Chord') continue
    for (const direction of children(event.element, 'StemDirection')) remove(direction)
  }
}
