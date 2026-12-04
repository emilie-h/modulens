import { VerovioToolkit } from 'verovio/esm'
import createVerovioModule from 'verovio/wasm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { parseMidi, type Song } from './midi'
import { Player } from './player'
import { barAt, buildPlayback, stepAt } from './timeline'

// A clarinet in B flat at 60 a minute: C, a D tied over the bar line, E, all repeated,
// and then a bar of rest.
const note = (step: string, tie = '') =>
  `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>2</duration>` +
  `${tie && `<tie type="${tie}"/>`}<voice>1</voice><type>half</type>` +
  `${tie && `<notations><tied type="${tie}"/></notations>`}</note>`
const SCORE = `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1">
<part-name>Clarinet</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes>
<divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign>
<line>2</line></clef><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>
<direction><sound tempo="60"/></direction><barline location="left"><repeat direction="forward"/></barline>
${note('C')}${note('D', 'start')}</measure><measure number="2">${note('D', 'stop')}${note('E')}
<barline location="right"><repeat direction="backward"/></barline></measure>
<measure number="3"><note><rest measure="yes"/><duration>4</duration><voice>1</voice></note></measure>
</part></score-partwise>`

describe('playback of a drawn score', () => {
  let song: Song
  let steps: ReturnType<typeof buildPlayback>['steps']
  let end: number

  beforeAll(async () => {
    const verovio = new VerovioToolkit(await createVerovioModule())
    verovio.setOptions({ adjustPageHeight: true, svgViewBox: true, footer: 'none' })
    expect(verovio.loadData(SCORE)).toBeTruthy()
    const built = buildPlayback(verovio)
    song = parseMidi(Uint8Array.from(atob(built.midi), (c) => c.charCodeAt(0)))
    steps = built.steps
    end = built.end
  }, 60_000)

  it('sounds at concert pitch, joins ties and plays repeats', () => {
    expect(song.notes.map((n) => n.pitch)).toEqual([58, 60, 62, 58, 60, 62])
    expect(song.notes.map((n) => Math.round(n.start))).toEqual([0, 2, 6, 8, 10, 14])
    expect(Math.round(song.notes[1]!.length)).toBe(4)
    expect(Math.round(song.duration)).toBe(16)
  })

  it('highlights each bar in turn, going back for the repeat', () => {
    expect(end).toBe(20) // the closing bar of rest counts
    expect(steps.map((s) => s.time)).toEqual([0, 4, 8, 12, 16])
    const [one, two, again, twoAgain, rest] = steps
    expect([again!.left, twoAgain!.left]).toEqual([one!.left, two!.left])
    expect(two!.left).toBeCloseTo(one!.right, 3)
    expect(rest!.left).toBeCloseTo(two!.right, 3)
    for (const s of steps) {
      expect(s.page).toBe(1)
      expect(s.left).toBeGreaterThan(0)
      expect(s.right).toBeGreaterThan(s.left)
      expect(s.right).toBeLessThan(1)
      expect(s.bottom).toBeGreaterThan(s.top)
    }
    expect(stepAt(steps, 5)).toBe(two)
    expect(stepAt(steps, 99)).toBe(rest)
    expect(stepAt(steps, -1)).toBeUndefined()
  })

  it('finds the bar under a click, at its first playing', () => {
    const two = steps[1]!
    expect(barAt(steps, 1, (two.left + two.right) / 2, (two.top + two.bottom) / 2)).toBe(two)
    expect(barAt(steps, 1, two.left, 0.999)).toBeUndefined()
    expect(barAt(steps, 2, two.left, two.top)).toBeUndefined()
  })
})

describe('player', () => {
  const SONG: Song = {
    notes: [0, 1, 2, 10].map((start) => ({ start, length: 1, pitch: 69, velocity: 90 })),
    duration: 11,
  }

  /** Records when each note is started, on a clock the test moves. */
  function setup() {
    vi.useFakeTimers()
    const starts: number[] = []
    /** The audio time each oscillator was last told to stop at. */
    const ends = new Map<object, number>()
    const param = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      setTargetAtTime() {},
    })
    const node = () => ({ connect: <T>(to: T) => to, gain: param(), frequency: param(), Q: param() })
    const context = {
      currentTime: 100,
      sampleRate: 100,
      destination: {},
      resume: async () => {},
      close: async () => {},
      createGain: node,
      createDynamicsCompressor: node,
      createBiquadFilter: node,
      createConvolver: node,
      createPeriodicWave: () => ({}),
      createBuffer: (_: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
      createOscillator: () => ({
        ...node(),
        detune: param(),
        setPeriodicWave() {},
        start(when: number) {
          // Each note has two oscillators; count it once.
          if (this.detune.value === 0) starts.push(Math.round((when - 100) * 100) / 100)
        },
        stop(when: number) {
          ends.set(this, when)
        },
        onended: null,
      }),
    }
    const player = new Player(() => {}, () => context as unknown as AudioContext)
    player.load(SONG)
    const advance = (seconds: number) => {
      for (let i = 0; i < seconds * 10; i++) {
        context.currentTime += 0.1
        vi.advanceTimersByTime(100)
      }
    }
    return { player, starts, advance, ends, now: () => context.currentTime }
  }

  afterEach(() => vi.useRealTimers())

  it('hands over notes shortly before they are due and stops at the end', () => {
    const { player, starts, advance } = setup()
    player.play()
    expect(starts).toEqual([0.05, 1.05])
    advance(5)
    expect(starts).toEqual([0.05, 1.05, 2.05])
    advance(7)
    expect(starts).toHaveLength(4)
    expect(player.playing).toBe(false)
    expect(player.position).toBe(0)
  })

  it('keeps its place when paused and silences what was scheduled', () => {
    const { player, starts, advance, ends, now } = setup()
    player.play()
    advance(1.5)
    player.pause()
    expect(player.position).toBeCloseTo(1.45, 5)
    expect(Math.max(...ends.values())).toBeLessThanOrEqual(now() + 0.11)
    starts.length = 0
    player.play()
    // The second note is still held at 1.45 s, so it sounds again at once.
    expect(starts[0]).toBeCloseTo(1.5, 1)
  })

  it('starts again at the end when looping', () => {
    const { player, starts, advance } = setup()
    player.loop = true
    player.play()
    starts.length = 0
    advance(12)
    expect(player.playing).toBe(true)
    expect(player.position).toBeLessThan(2)
    // The first note is handed over a second time.
    expect(starts.length).toBeGreaterThan(2)
  })

  it('jumps to another place while playing', () => {
    const { player, starts, advance } = setup()
    player.play()
    starts.length = 0
    player.seek(10.5)
    expect(player.playing).toBe(true)
    expect(starts).toEqual([0]) // the note held at that moment sounds at once
    advance(0.2)
    expect(player.position).toBeCloseTo(10.65, 2)
  })
})
