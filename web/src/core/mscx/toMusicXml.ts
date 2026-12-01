/**
 * Convert MuseScore XML to MusicXML, for the preview and the MusicXML download.
 * Anything this cannot carry over is reported, never dropped silently. (It still
 * stays in the MuseScore download, which is edited in place.)
 */
import { child, childText, children, type Element } from '../musicxml/xml'
import {
  GRACE_TAGS,
  TPQ,
  isGrace,
  readDots,
  readBars,
  readParts,
  spellTpc,
  walkVoice,
  writtenKey,
  type Bar,
  type PartModel,
  type TimedElement,
} from './model'
import { parseMscx } from './transpose'

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const tag = (name: string, content: string | number, attributes = '') =>
  `<${name}${attributes}>${typeof content === 'string' ? content : String(content)}</${name}>`

const CLEFS: Record<string, [sign: string, line: number, octave?: number]> = {
  G: ['G', 2],
  G8va: ['G', 2, 1],
  G8vb: ['G', 2, -1],
  G15ma: ['G', 2, 2],
  G15mb: ['G', 2, -2],
  F: ['F', 4],
  F8va: ['F', 4, 1],
  F8vb: ['F', 4, -1],
  C1: ['C', 1],
  C2: ['C', 2],
  C3: ['C', 3],
  C4: ['C', 4],
  C5: ['C', 5],
  PERC: ['percussion', 2],
}

const ACCIDENTALS: Record<string, string> = {
  accidentalDoubleFlat: 'flat-flat',
  accidentalFlat: 'flat',
  accidentalNatural: 'natural',
  accidentalSharp: 'sharp',
  accidentalDoubleSharp: 'double-sharp',
}

const ARTICULATIONS: [pattern: RegExp, name: string][] = [
  [/^articStaccatissimo/, 'staccatissimo'],
  [/^articStaccato/, 'staccato'],
  [/^articTenuto(Above|Below)$/, 'tenuto'],
  [/^articAccent(Above|Below)$/, 'accent'],
  [/^articMarcato(Above|Below)$/, 'strong-accent'],
]

const DYNAMICS = ['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'fp', 'fz']

const CHORD_KINDS: Record<string, string> = {
  '': 'major',
  m: 'minor',
  '7': 'dominant',
  m7: 'minor-seventh',
  maj7: 'major-seventh',
  Maj7: 'major-seventh',
  dim: 'diminished',
  dim7: 'diminished-seventh',
  aug: 'augmented',
  sus4: 'suspended-fourth',
  sus2: 'suspended-second',
  '6': 'major-sixth',
  m6: 'minor-sixth',
  '9': 'dominant-ninth',
}

const TYPE_NAMES: Record<string, string> = { long: 'long', breve: 'breve' }

/** Settings with no effect on how the music reads, safe to leave out. */
const IGNORED = new Set([
  'eid', 'linked', 'linkedMain', 'offset', 'visible', 'color', 'z', 'autoplace', 'minDistance',
  'velocity', 'veloType', 'play', 'small', 'tuning', 'LayerTag', 'placement', 'duration',
])
const CHORD_HANDLED = new Set([
  'durationType', 'dots', 'Note', 'Lyrics', 'Spanner', 'Articulation', 'StemDirection',
  'BeamMode', 'noStem', 'Ornament', ...GRACE_TAGS,
])
const NOTE_HANDLED = new Set(['pitch', 'tpc', 'tpc2', 'Accidental', 'Spanner'])
const REST_HANDLED = new Set(['durationType', 'dots', 'Fermata'])

interface NoteBlock {
  /** One chord or rest, as several <note> elements. Beams are added at the end. */
  notes: { head: string; tail: string }[]
  beams: string[]
  onset: number
  /** Number of beams this duration carries: 0 for quarters and longer. */
  flags: number
  beamMode?: string
  rest: boolean
  grace: boolean
}

type Item = string | NoteBlock

interface Volta {
  start: number
  stop: number
  number: string
  text: string
  closed: boolean
}

export interface Converted {
  xml: string
  warnings: string[]
}

export function mscxToMusicXml(mscx: string): Converted {
  const { score, root } = parseMscx(mscx)
  const parts = readParts(score)
  const staves = new Map(children(score, 'Staff').map((s) => [s.getAttribute('id') ?? '', s]))
  const unsupported = new Set<string>()

  const meta = new Map(
    children(score, 'metaTag').map((m) => [m.getAttribute('name'), m.textContent ?? '']),
  )
  const frameText = new Map<string, string>()
  for (const staff of staves.values()) {
    for (const box of children(staff, 'VBox')) {
      for (const text of children(box, 'Text')) {
        frameText.set(childText(text, 'style') ?? '', childText(text, 'text') ?? '')
      }
    }
  }
  const title = frameText.get('title') || meta.get('workTitle') || ''
  const composer = frameText.get('composer') || meta.get('composer') || ''

  // Endings apply to every part but are stored on the first staff only.
  const voltas = readVoltas(children(score, 'Staff')[0])

  const partList: string[] = []
  const bodies: string[] = []
  parts.forEach((part, index) => {
    const own = part.staffIds.map((id) => staves.get(id)).filter((s): s is Element => !!s)
    if (own.length === 0) return
    const id = `P${index + 1}`
    partList.push(tag('score-part', tag('part-name', escape(part.name)), ` id="${id}"`))
    bodies.push(tag('part', convertPart(part, own, voltas, index === 0, unsupported), ` id="${id}"`))
  })

  const header =
    (title ? tag('work', tag('work-title', escape(title))) : '') +
    (composer
      ? tag('identification', tag('creator', escape(composer), ' type="composer"'))
      : '')

  const version = root.getAttribute('version')
  const warnings = unsupported.size
    ? [
        `Not shown in the preview or MusicXML download: ${[...unsupported].sort().join(', ')}. These stay in the MuseScore download.`,
      ]
    : []
  return {
    xml:
      `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Converted from MuseScore ${escape(version ?? '')} -->\n` +
      `<score-partwise version="4.0">${header}${tag('part-list', partList.join(''))}${bodies.join('')}</score-partwise>`,
    warnings,
  }
}

function readVoltas(staff: Element | undefined): Volta[] {
  if (!staff) return []
  const out: Volta[] = []
  children(staff, 'Measure').forEach((measure, index) => {
    for (const voice of children(measure, 'voice')) {
      for (const spanner of children(voice, 'Spanner')) {
        const volta = child(spanner, 'Volta')
        const next = child(spanner, 'next')
        if (!volta || !next) continue
        const location = child(next, 'location')
        const length = Number((location && childText(location, 'measures')) || 1)
        const number = childText(volta, 'endings') || '1'
        out.push({
          start: index,
          stop: index + Math.max(length, 1) - 1,
          number,
          text: childText(volta, 'beginText') || `${number}.`,
          closed: !!childText(volta, 'endHookType'),
        })
      }
    }
  })
  return out
}

function convertPart(
  part: PartModel,
  staves: Element[],
  voltas: Volta[],
  isFirstPart: boolean,
  unsupported: Set<string>,
): string {
  const bars = staves.map(readBars)
  const keys = staves.map(() => 0)
  const slurs = new Map<string, number[]>()
  const openSlurs = new Set<number>()
  let time = ''

  const slurTags = (chord: Element, voiceId: string): string => {
    let out = ''
    for (const spanner of children(chord, 'Spanner')) {
      if (spanner.getAttribute('type') !== 'Slur') continue
      const queue = slurs.get(voiceId) ?? []
      slurs.set(voiceId, queue)
      if (child(spanner, 'prev') && queue.length) {
        const number = queue.shift()!
        openSlurs.delete(number)
        out += `<slur type="stop" number="${number}"/>`
      }
      if (child(spanner, 'next')) {
        let number = 1
        while (openSlurs.has(number)) number += 1
        openSlurs.add(number)
        queue.push(number)
        out += `<slur type="start" number="${number}"/>`
      }
    }
    return out
  }

  return bars[0]
    .map((first, index) => {
      const perStaff = bars.map((b) => b[index] ?? { ...first, element: undefined })
      let attributes = index === 0 ? tag('divisions', TPQ) : ''

      // Key, time and clef changes that sit at the start of the bar.
      const startKeys: string[] = []
      const startClefs: string[] = []
      const atStart = new Set<Element>()
      perStaff.forEach((bar, s) => {
        let keyHere: number | undefined = index === 0 ? 0 : undefined
        let clefHere: string | undefined = index === 0 ? (part.defaultClefs[s] ?? 'G') : undefined
        for (const voice of bar.element ? children(bar.element, 'voice') : []) {
          for (const event of walkVoice(voice, bar.ticks)) {
            if (event.onset !== 0) continue
            if (event.element.tagName === 'KeySig') {
              const value = writtenKey(event.element)
              if (value === undefined) unsupported.add('custom key signature')
              else keyHere = value
              atStart.add(event.element)
            } else if (event.element.tagName === 'Clef') {
              clefHere = childText(event.element, 'concertClefType') ?? clefHere
              atStart.add(event.element)
            }
          }
        }
        if (keyHere !== undefined) {
          keys[s] = keyHere
          startKeys.push(keyXml(keyHere, s, staves.length))
        }
        if (clefHere !== undefined) startClefs.push(clefXml(clefHere, s, staves.length, unsupported))
      })
      attributes += startKeys.join('')

      const signature = `${first.timeSignature.beats}/${first.timeSignature.beatType}`
      if (signature !== time) {
        time = signature
        attributes += tag(
          'time',
          tag('beats', first.timeSignature.beats) + tag('beat-type', first.timeSignature.beatType),
        )
      }
      if (index === 0 && staves.length > 1) attributes += tag('staves', staves.length)
      attributes += startClefs.join('')
      if (index === 0 && part.settings.chromatic) {
        attributes += tag(
          'transpose',
          tag('diatonic', part.settings.diatonic) + tag('chromatic', part.settings.chromatic),
        )
      }

      let body = attributes ? tag('attributes', attributes) : ''
      body += barlines(first, voltas, index, 'left')

      let cursor = 0
      perStaff.forEach((bar, s) => {
        if (!bar.element) return
        children(bar.element, 'voice').forEach((voice, v) => {
          const events = walkVoice(voice, bar.ticks)
          if (events.length === 0) return
          if (cursor > 0) body += tag('backup', tag('duration', cursor))
          cursor = 0
          const items: Item[] = []
          let fermata = false

          for (const event of events) {
            const name = event.element.tagName
            if (event.onset > cursor) {
              items.push(tag('forward', tag('duration', event.onset - cursor)))
              cursor = event.onset
            }
            if (name === 'Chord' || name === 'Rest') {
              items.push(
                noteBlock(event, {
                  staff: s,
                  staffCount: staves.length,
                  voice: s * 4 + v + 1,
                  barTicks: bar.ticks,
                  chromatic: part.settings.chromatic,
                  percussion: part.settings.percussion,
                  slurs: slurTags,
                  fermata,
                  unsupported,
                }),
              )
              fermata = false
              cursor += event.duration
            } else if (name === 'Fermata') {
              fermata = true
            } else if (!atStart.has(event.element)) {
              items.push(otherElement(event.element, s, staves.length, keys, isFirstPart, unsupported))
            }
          }
          addBeams(items, bar)
          body += items.map(renderItem).join('')
        })
      })

      body += barlines(first, voltas, index, 'right')
      return tag('measure', body, ` number="${index + 1}"`)
    })
    .join('')
}

const staffNumber = (staff: number, count: number) => (count > 1 ? ` number="${staff + 1}"` : '')

function keyXml(fifths: number, staff: number, count: number): string {
  return tag('key', tag('fifths', fifths), staffNumber(staff, count))
}

function clefXml(type: string, staff: number, count: number, unsupported: Set<string>): string {
  if (!CLEFS[type]) unsupported.add(`clef "${type}"`)
  const [sign, line, octave] = CLEFS[type] ?? CLEFS.G
  return tag(
    'clef',
    tag('sign', sign) + tag('line', line) + (octave ? tag('clef-octave-change', octave) : ''),
    staffNumber(staff, count),
  )
}

function barlines(bar: Bar, voltas: Volta[], index: number, side: 'left' | 'right'): string {
  let style = ''
  let repeat = ''
  let ending = ''
  if (side === 'left') {
    if (child(bar.element, 'startRepeat')) {
      style = 'heavy-light'
      repeat = '<repeat direction="forward"/>'
    }
    for (const volta of voltas.filter((v) => v.start === index)) {
      ending += tag('ending', escape(volta.text), ` number="${escape(volta.number)}" type="start"`)
    }
  } else {
    for (const voice of children(bar.element, 'voice')) {
      for (const line of children(voice, 'BarLine')) {
        const subtype = childText(line, 'subtype')
        if (subtype === 'double') style = 'light-light'
        if (subtype === 'end') style = 'light-heavy'
      }
    }
    if (child(bar.element, 'endRepeat')) {
      style = 'light-heavy'
      repeat = '<repeat direction="backward"/>'
    }
    for (const volta of voltas.filter((v) => v.stop === index)) {
      const type = volta.closed ? 'stop' : 'discontinue'
      ending += `<ending number="${escape(volta.number)}" type="${type}"/>`
    }
  }
  if (!style && !repeat && !ending) return ''
  return tag(
    'barline',
    (style ? tag('bar-style', style) : '') + ending + repeat,
    ` location="${side}"`,
  )
}

interface NoteContext {
  staff: number
  staffCount: number
  voice: number
  barTicks: number
  chromatic: number
  percussion: boolean
  slurs: (chord: Element, voiceId: string) => string
  fermata: boolean
  unsupported: Set<string>
}

function report(element: Element, handled: Set<string>, unsupported: Set<string>) {
  for (const c of children(element)) {
    if (!handled.has(c.tagName) && !IGNORED.has(c.tagName)) unsupported.add(c.tagName)
  }
}

function noteBlock(event: TimedElement, context: NoteContext): NoteBlock {
  const { element } = event
  const rest = element.tagName === 'Rest'
  const grace = !rest && isGrace(element)
  const type = childText(element, 'durationType') ?? 'quarter'
  const dots = readDots(element)
  const wholeBar = type === 'measure'
  const flags = { eighth: 1, '16th': 2, '32nd': 3, '64th': 4, '128th': 5 }[type] ?? 0

  const shape =
    (wholeBar ? '' : tag('type', escape(TYPE_NAMES[type] ?? type))) + '<dot/>'.repeat(dots)
  const timing = event.tuplets.length
    ? tag(
        'time-modification',
        tag('actual-notes', event.tuplets.reduce((n, t) => n * t.actual, 1)) +
          tag('normal-notes', event.tuplets.reduce((n, t) => n * t.normal, 1)),
      )
    : ''
  const staff = context.staffCount > 1 ? tag('staff', context.staff + 1) : ''
  const graceTag = grace
    ? `<grace${child(element, 'acciaccatura') ? ' slash="yes"' : ''}/>`
    : ''
  const duration = grace ? '' : tag('duration', event.duration)

  // Markings that belong to the chord as a whole go on its first note.
  let notations = ''
  if (event.tupletStarts) notations += '<tuplet type="start"/>'
  if (event.tupletStops) notations += '<tuplet type="stop"/>'
  if (context.fermata || child(element, 'Fermata')) notations += '<fermata/>'

  let lyrics = ''
  if (rest) {
    report(element, REST_HANDLED, context.unsupported)
    return {
      notes: [
        {
          head:
            (wholeBar ? '<rest measure="yes"/>' : '<rest/>') +
            duration +
            tag('voice', context.voice) +
            shape +
            timing +
            staff,
          tail: notations ? tag('notations', notations) : '',
        },
      ],
      beams: [],
      onset: event.onset,
      flags: 0,
      rest: true,
      grace: false,
    }
  }

  report(element, CHORD_HANDLED, context.unsupported)
  notations += context.slurs(element, String(context.voice))
  const articulations: string[] = []
  // MuseScore 4 lists ornaments separately; older files mix them with articulations.
  const markings = [...children(element, 'Articulation'), ...children(element, 'Ornament')]
  for (const articulation of markings) {
    const subtype = childText(articulation, 'subtype') ?? ''
    if (subtype === 'ornamentTrill') {
      notations += tag('ornaments', '<trill-mark/>')
      continue
    }
    const match = ARTICULATIONS.find(([pattern]) => pattern.test(subtype))
    if (match) articulations.push(`<${match[1]}/>`)
    else context.unsupported.add(subtype || 'articulation')
  }
  if (articulations.length) notations += tag('articulations', articulations.join(''))
  for (const spanner of children(element, 'Spanner')) {
    const kind = spanner.getAttribute('type') ?? 'line'
    if (kind !== 'Slur') context.unsupported.add(kind)
  }

  for (const lyric of children(element, 'Lyrics')) {
    const text = childText(lyric, 'text')
    if (!text) continue
    lyrics += tag(
      'lyric',
      tag('syllabic', escape(childText(lyric, 'syllabic') ?? 'single')) + tag('text', escape(text)),
      ` number="${Number(childText(lyric, 'no') || 0) + 1}"`,
    )
  }

  const notes = children(element, 'Note').map((note, i) => {
    report(note, NOTE_HANDLED, context.unsupported)
    const midi = Number(childText(note, 'pitch'))
    const tpc2 = childText(note, 'tpc2')
    const pitch =
      tpc2 === undefined
        ? spellTpc(Number(childText(note, 'tpc')), midi - context.chromatic)
        : spellTpc(Number(tpc2), midi - context.chromatic)
    const pitchXml = context.percussion
      ? tag('unpitched', tag('display-step', pitch.step) + tag('display-octave', pitch.octave))
      : tag(
          'pitch',
          tag('step', pitch.step) +
            (pitch.alter ? tag('alter', pitch.alter) : '') +
            tag('octave', pitch.octave),
        )

    let ties = ''
    let tied = ''
    for (const spanner of children(note, 'Spanner')) {
      const kind = spanner.getAttribute('type') ?? 'line'
      if (kind !== 'Tie') {
        context.unsupported.add(kind)
        continue
      }
      if (child(spanner, 'prev')) {
        ties += '<tie type="stop"/>'
        tied += '<tied type="stop"/>'
      }
      if (child(spanner, 'next')) {
        ties += '<tie type="start"/>'
        tied += '<tied type="start"/>'
      }
    }

    const accidentalElement = child(note, 'Accidental')
    let accidental = ''
    if (accidentalElement) {
      const name = ACCIDENTALS[childText(accidentalElement, 'subtype') ?? '']
      if (name) accidental = tag('accidental', name)
      else context.unsupported.add('special accidental')
    }

    const all = tied + (i === 0 ? notations : '')
    return {
      head:
        graceTag +
        (i > 0 ? '<chord/>' : '') +
        pitchXml +
        duration +
        ties +
        tag('voice', context.voice) +
        shape +
        accidental +
        timing +
        staff,
      tail: (all ? tag('notations', all) : '') + (i === 0 ? lyrics : ''),
    }
  })

  return {
    notes,
    beams: [],
    onset: event.onset,
    flags,
    beamMode: childText(element, 'BeamMode'),
    rest: false,
    grace,
  }
}

/**
 * MuseScore works out beams when it opens a file and does not save them, so we
 * do the same: join short notes that fall within one beat.
 */
function addBeams(items: Item[], bar: Bar) {
  const { beats, beatType } = bar.timeSignature
  const compound = beatType === 8 && beats > 3 && beats % 3 === 0
  const beat = compound ? 1.5 * TPQ : beatType === 2 ? 2 * TPQ : TPQ

  const groups: NoteBlock[][] = []
  let group: NoteBlock[] = []
  const close = () => {
    if (group.length > 1) groups.push(group)
    group = []
  }
  for (const item of items) {
    if (typeof item === 'string') continue
    if (item.grace) continue
    if (item.rest || item.flags === 0 || item.beamMode === 'no') {
      close()
      continue
    }
    const previous = group.at(-1)
    if (
      previous &&
      (Math.floor(previous.onset / beat) !== Math.floor(item.onset / beat) ||
        item.beamMode === 'begin')
    ) {
      close()
    }
    group.push(item)
  }
  close()

  for (const members of groups) {
    members.forEach((member, i) => {
      for (let level = 1; level <= member.flags; level++) {
        const before = i > 0 && members[i - 1].flags >= level
        const after = i < members.length - 1 && members[i + 1].flags >= level
        let value: string
        if (before && after) value = 'continue'
        else if (after) value = 'begin'
        else if (before) value = 'end'
        else value = i === 0 ? 'forward hook' : 'backward hook'
        member.beams.push(`<beam number="${level}">${value}</beam>`)
      }
    })
  }
}

function renderItem(item: Item): string {
  if (typeof item === 'string') return item
  return item.notes
    .map((n, i) => tag('note', n.head + (i === 0 ? item.beams.join('') : '') + n.tail))
    .join('')
}

/** Everything in a voice that is not a note: text, tempo, chord names and so on. */
function otherElement(
  element: Element,
  staff: number,
  staffCount: number,
  keys: number[],
  isFirstPart: boolean,
  unsupported: Set<string>,
): string {
  const name = element.tagName
  const staffTag = staffCount > 1 ? tag('staff', staff + 1) : ''
  const direction = (content: string, extra = '', placement = 'above') =>
    tag(
      'direction',
      tag('direction-type', content) + staffTag + extra,
      ` placement="${placement}"`,
    )
  const plainText = () => (child(element, 'text')?.textContent ?? '').trim()

  switch (name) {
    case 'KeySig': {
      const value = writtenKey(element)
      if (value === undefined) {
        unsupported.add('custom key signature')
        return ''
      }
      keys[staff] = value
      return tag('attributes', keyXml(value, staff, staffCount))
    }
    case 'Clef': {
      const type = childText(element, 'concertClefType')
      return type ? tag('attributes', clefXml(type, staff, staffCount, unsupported)) : ''
    }
    case 'TimeSig':
    case 'BarLine':
      return '' // handled at bar level
    case 'Tempo': {
      if (!isFirstPart) return ''
      const bpm = Math.round(Number(childText(element, 'tempo') || 2) * 60)
      return direction(
        tag('metronome', tag('beat-unit', 'quarter') + tag('per-minute', bpm)),
        `<sound tempo="${bpm}"/>`,
      )
    }
    case 'SystemText':
    case 'StaffText':
    case 'RehearsalMark': {
      const text = plainText()
      return text ? direction(tag('words', escape(text))) : ''
    }
    case 'Dynamic': {
      const subtype = childText(element, 'subtype') ?? ''
      return direction(
        tag(
          'dynamics',
          DYNAMICS.includes(subtype)
            ? `<${subtype}/>`
            : tag('other-dynamics', escape(subtype)),
        ),
        '',
        'below',
      )
    }
    case 'Harmony':
      return harmonyXml(element, staffTag, unsupported)
    case 'Spanner': {
      const kind = element.getAttribute('type') ?? 'line'
      if (kind !== 'Volta') unsupported.add(kind)
      return ''
    }
    default:
      if (!IGNORED.has(name)) unsupported.add(name)
      return ''
  }
}

function harmonyXml(element: Element, staffTag: string, unsupported: Set<string>): string {
  const info = child(element, 'harmonyInfo') ?? element
  const root = childText(info, 'root')
  const suffix = childText(info, 'name') ?? ''
  if (root === undefined) {
    return suffix ? tag('direction', tag('direction-type', tag('words', escape(suffix))) + staffTag) : ''
  }
  const noteName = (prefix: string, tpc: number) => {
    const { step, alter } = spellTpc(tpc, 60)
    return tag(
      prefix,
      tag(`${prefix}-step`, step) + (alter ? tag(`${prefix}-alter`, alter) : ''),
    )
  }
  const bass = childText(info, 'bass') ?? childText(info, 'base')
  if (children(info, 'degree').length) unsupported.add('altered chord details')
  return tag(
    'harmony',
    noteName('root', Number(root)) +
      tag('kind', CHORD_KINDS[suffix] ?? 'other', ` text="${escape(suffix)}"`) +
      (bass === undefined ? '' : noteName('bass', Number(bass))) +
      staffTag,
  )
}
