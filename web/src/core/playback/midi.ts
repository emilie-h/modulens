/** Reads the notes to sound out of a Standard MIDI File, in seconds. */

export interface Note {
  /** Seconds from the start of the score. */
  start: number
  length: number
  /** MIDI note number: 60 is middle C. */
  pitch: number
  /** 1 to 127. */
  velocity: number
}

export interface Song {
  /** In the order they begin. */
  notes: Note[]
  duration: number
}

interface Event {
  tick: number
  /** Microseconds per quarter note, on tempo events only. */
  tempo?: number
  channel?: number
  pitch?: number
  /** Zero ends a note. */
  velocity?: number
}

const DRUM_CHANNEL = 9

export function parseMidi(bytes: Uint8Array): Song {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (bytes.length < 14 || tag(0) !== 'MThd') throw new Error('Not a MIDI file')
  const ticksPerQuarter = view.getUint16(12)
  if (!ticksPerQuarter || ticksPerQuarter & 0x8000) throw new Error('Unsupported MIDI timing')

  const events: Event[] = []
  let at = 8 + view.getUint32(4)
  while (at + 8 <= bytes.length) {
    const end = Math.min(at + 8 + view.getUint32(at + 4), bytes.length)
    if (tag(at) === 'MTrk') readTrack(bytes.subarray(at + 8, end), events)
    at = end
  }
  // At the same moment: tempo first, then ends of notes, so repeated notes stay apart.
  const rank = (e: Event) => (e.tempo ? 0 : e.velocity === 0 ? 1 : 2)
  events.sort((a, b) => a.tick - b.tick || rank(a) - rank(b))

  const notes: Note[] = []
  const sounding = new Map<number, Note[]>()
  let tempo = 500_000 // 120 quarter notes a minute until the file says otherwise
  let tick = 0
  let seconds = 0
  let duration = 0
  for (const event of events) {
    seconds += ((event.tick - tick) * tempo) / ticksPerQuarter / 1e6
    tick = event.tick
    if (event.tempo) {
      tempo = event.tempo
      continue
    }
    if (event.channel === DRUM_CHANNEL) continue
    const key = event.channel! * 128 + event.pitch!
    if (event.velocity) {
      const note = { start: seconds, length: 0, pitch: event.pitch!, velocity: event.velocity }
      notes.push(note)
      sounding.set(key, [...(sounding.get(key) ?? []), note])
    } else {
      const note = sounding.get(key)?.shift()
      if (!note) continue
      note.length = seconds - note.start
      duration = Math.max(duration, seconds)
    }
  }
  return { notes: notes.filter((n) => n.length > 0), duration }
}

function readTrack(data: Uint8Array, events: Event[]) {
  let at = 0
  let tick = 0
  let status = 0
  const number = () => {
    let value = 0
    let byte: number
    do {
      byte = data[at++] ?? 0
      value = value * 128 + (byte & 0x7f)
    } while (byte & 0x80)
    return value
  }
  while (at < data.length) {
    tick += number()
    // A byte below 0x80 is data: the previous status still applies.
    if (data[at]! & 0x80) status = data[at++]!
    if (status === 0xff) {
      const type = data[at++]
      const length = number()
      if (type === 0x51 && length === 3) {
        events.push({ tick, tempo: (data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]! })
      }
      at += length
      status = 0
    } else if (status === 0xf0 || status === 0xf7) {
      const length = number()
      at += length
      status = 0
    } else {
      const kind = status & 0xf0
      if (kind < 0x80) throw new Error('Damaged MIDI track')
      const first = data[at++]!
      const second = kind === 0xc0 || kind === 0xd0 ? 0 : data[at++]!
      if (kind === 0x80 || kind === 0x90) {
        const velocity = kind === 0x80 ? 0 : second
        events.push({ tick, channel: status & 0x0f, pitch: first, velocity })
      }
    }
  }
}
