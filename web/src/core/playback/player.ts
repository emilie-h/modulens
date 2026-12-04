/**
 * Plays a song with the Web Audio API. The sound, a soft piano-like tone in a small room, is
 * made here, so nothing has to be downloaded, which the security policy would not allow.
 */
import type { Note, Song } from './midi'

/** Notes are handed to the audio system this far ahead, enough for a background tab. */
const AHEAD = 1.5
const TICK_MILLISECONDS = 100
const RELEASE = 0.35
/** Strength of each harmonic of the tone, from the fundamental up. */
const HARMONICS = [1, 0.42, 0.18, 0.1, 0.05, 0.025]
const ROOM_SECONDS = 1.8

export class Player {
  private context?: AudioContext
  private output?: AudioNode
  private tone?: PeriodicWave
  /** Everything of one run of playing goes through here, so it can be faded out at once. */
  private bus?: GainNode
  private song: Song = { notes: [], duration: 0 }
  /** Score time at which playing last started or was paused. */
  private offset = 0
  /** Audio clock time that matches `offset`, while playing. */
  private since = 0
  private next = 0
  private timer?: ReturnType<typeof setInterval>
  private readonly voices = new Set<OscillatorNode>()
  playing = false
  /** Start again from the top on reaching the end. */
  loop = false

  constructor(
    private readonly onChange: () => void,
    private readonly createContext: () => AudioContext = () => new AudioContext(),
  ) {}

  get duration() {
    return this.song.duration
  }

  /** Seconds into the score. */
  get position() {
    if (!this.playing) return this.offset
    const elapsed = Math.max(0, this.context!.currentTime - this.since)
    return Math.min(this.offset + elapsed, this.song.duration)
  }

  /** Browsers only allow sound after a click: call this from the click itself. */
  unlock() {
    if (!this.context) {
      const context = (this.context = this.createContext())
      const level = context.createGain()
      level.gain.value = 0.2
      // Keeps big chords from distorting.
      const limiter = context.createDynamicsCompressor()
      limiter.connect(context.destination)
      level.connect(limiter)
      const room = context.createConvolver()
      room.buffer = roomEcho(context)
      const echo = context.createGain()
      echo.gain.value = 0.3
      level.connect(room).connect(echo).connect(limiter)
      this.output = level
      this.tone = context.createPeriodicWave(
        new Float32Array(HARMONICS.length + 1),
        Float32Array.from([0, ...HARMONICS]),
      )
    }
    void this.context.resume()
  }

  /** Replaces the music, keeping the position, and carries on if it was playing. */
  load(song: Song) {
    this.restart(() => {
      this.song = song
      this.offset = Math.min(this.offset, song.duration)
    })
  }

  play() {
    if (this.playing || !this.song.notes.length) return
    this.unlock()
    if (this.offset >= this.song.duration) this.offset = 0
    this.playing = true
    this.since = this.context!.currentTime + 0.05
    this.bus = this.context!.createGain()
    this.bus.connect(this.output!)
    // Start with the first note that has not finished, so a held note is heard after a jump.
    this.next = this.song.notes.findIndex((n) => n.start + n.length > this.offset + 0.005)
    if (this.next < 0) this.next = this.song.notes.length
    this.schedule()
    this.timer = setInterval(() => this.schedule(), TICK_MILLISECONDS)
    this.onChange()
  }

  pause() {
    if (!this.playing) return
    this.offset = this.position
    this.halt()
    this.onChange()
  }

  stop() {
    this.halt()
    this.offset = 0
    this.onChange()
  }

  seek(time: number) {
    this.restart(() => {
      this.offset = Math.min(Math.max(time, 0), this.song.duration)
    })
  }

  dispose() {
    this.halt()
    void this.context?.close()
    this.context = undefined
  }

  private restart(change: () => void) {
    const resume = this.playing
    if (resume) {
      this.offset = this.position
      this.halt()
    }
    change()
    if (resume) this.play()
    if (!this.playing) this.onChange()
  }

  private halt() {
    this.playing = false
    clearInterval(this.timer)
    if (!this.bus) return
    const now = this.context!.currentTime
    // A very short fade, because cutting a sound off dead makes a click.
    this.bus.gain.setTargetAtTime(0, now, 0.015)
    for (const voice of this.voices) voice.stop(now + 0.1)
    this.voices.clear()
    this.bus = undefined
  }

  private schedule() {
    if (this.position >= this.song.duration) {
      this.stop()
      if (this.loop) this.play()
      return
    }
    const until = this.position + AHEAD
    for (; this.next < this.song.notes.length; this.next++) {
      const note = this.song.notes[this.next]!
      if (note.start > until) break
      if (note.start + note.length > this.offset + 0.005) this.sound(note)
    }
  }

  /** Struck softly, bright at first and mellowing as it dies away, like a piano string. */
  private sound(note: Note) {
    const context = this.context!
    const at = (time: number) => this.since + time - this.offset
    const begin = Math.max(at(note.start), context.currentTime)
    const end = Math.max(at(note.start + note.length), begin + 0.05)
    const frequency = 440 * 2 ** ((note.pitch - 69) / 12)
    const loudness = (note.velocity / 127) ** 1.5
    // Low notes ring longer than high ones.
    const fade = 1.1 * 2 ** ((60 - note.pitch) / 30)

    const envelope = context.createGain()
    envelope.gain.setValueAtTime(0, begin)
    envelope.gain.linearRampToValueAtTime(loudness, begin + 0.008)
    envelope.gain.setTargetAtTime(0, begin + 0.008, fade)
    envelope.gain.setTargetAtTime(0, end, RELEASE / 5)
    envelope.connect(this.bus!)

    const softener = context.createBiquadFilter()
    softener.type = 'lowpass'
    softener.Q.value = 0.5
    softener.frequency.setValueAtTime(Math.min(frequency * 7 + 800, 9000), begin)
    softener.frequency.setTargetAtTime(Math.min(frequency * 2 + 300, 5000), begin, 0.25)
    softener.connect(envelope)

    // Two strings a hair out of tune with each other make the tone warmer.
    for (const cents of [0, 5]) {
      const oscillator = context.createOscillator()
      oscillator.setPeriodicWave(this.tone!)
      oscillator.frequency.value = frequency
      oscillator.detune.value = cents
      oscillator.connect(softener)
      oscillator.start(begin)
      oscillator.stop(end + RELEASE)
      this.voices.add(oscillator)
      oscillator.onended = () => this.voices.delete(oscillator)
    }
  }
}

/** The echo of a small room: noise that dies away, a little different in each ear. */
function roomEcho(context: BaseAudioContext): AudioBuffer {
  const length = Math.round(context.sampleRate * ROOM_SECONDS)
  const echo = context.createBuffer(2, length, context.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const samples = echo.getChannelData(channel)
    for (let i = 0; i < length; i++) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3
    }
  }
  return echo
}
