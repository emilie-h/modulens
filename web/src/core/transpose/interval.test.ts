import { describe, expect, it } from 'vitest'
import {
  STEPS,
  fifthsOf,
  intervalForKeys,
  intervalForSemitones,
  intervalInKey,
  midiOf,
  noteFifths,
  noteFromFifths,
  transposeKey,
  transposeNoteName,
  transposePitch,
  type Pitch,
} from './interval'

const KEYS = Array.from({ length: 15 }, (_, i) => i - 7)
const ALL_PITCHES: Pitch[] = STEPS.flatMap((step) =>
  [-1, 0, 1].map((alter) => ({ step, alter, octave: 4 })),
)

describe('intervalForKeys', () => {
  it('spells a major second up from C to D', () => {
    expect(intervalForKeys(0, 2, 'up')).toEqual({ steps: 1, semitones: 2 })
  })

  it('spells C to E flat up as a minor third', () => {
    expect(intervalForKeys(0, -3, 'up')).toEqual({ steps: 2, semitones: 3 })
  })

  it('goes down a major sixth for C to E flat downwards', () => {
    expect(intervalForKeys(0, -3, 'down')).toEqual({ steps: -5, semitones: -9 })
  })

  it('keeps enharmonic key changes in the same register', () => {
    // C sharp major to D flat major, and the reverse.
    expect(intervalForKeys(7, -5, 'up')).toEqual({ steps: 1, semitones: 0 })
    expect(intervalForKeys(-5, 7, 'up')).toEqual({ steps: -1, semitones: 0 })
  })

  it('lands on the requested key, in the requested direction, for every pair', () => {
    for (const from of KEYS) {
      for (const to of KEYS) {
        for (const direction of ['up', 'down'] as const) {
          const iv = intervalForKeys(from, to, direction)
          expect(from + fifthsOf(iv)).toBe(to)
          if (direction === 'up') expect(iv.semitones).toBeGreaterThanOrEqual(0)
          else expect(iv.semitones).toBeLessThanOrEqual(0)
          expect(Math.abs(iv.semitones)).toBeLessThan(12)
        }
      }
    }
  })
})

describe('transposePitch', () => {
  it('moves by exactly the requested semitones for every key pair', () => {
    for (const from of KEYS) {
      for (const to of KEYS) {
        const iv = intervalForKeys(from, to, 'up')
        for (const p of ALL_PITCHES) {
          const out = transposePitch(p, iv)
          expect(midiOf(out)).toBe(midiOf(p) + iv.semitones)
          expect(Math.abs(out.alter)).toBeLessThanOrEqual(2)
        }
      }
    }
  })

  it('changes octave when crossing from B to C', () => {
    const upSemitone = { steps: 1, semitones: 1 }
    expect(transposePitch({ step: 'B', alter: 0, octave: 4 }, upSemitone)).toEqual({
      step: 'C',
      alter: 0,
      octave: 5,
    })
  })

  it('round-trips when no respelling is forced', () => {
    const iv = { steps: 2, semitones: 3 }
    const back = { steps: -2, semitones: -3 }
    for (const p of ALL_PITCHES.filter((x) => x.alter === 0)) {
      expect(transposePitch(transposePitch(p, iv), back)).toEqual(p)
    }
  })

  it('respells rather than writing a triple sharp', () => {
    const augmentedUnison = { steps: 0, semitones: 1 }
    expect(transposePitch({ step: 'F', alter: 2, octave: 4 }, augmentedUnison)).toEqual({
      step: 'G',
      alter: 1,
      octave: 4,
    })
  })
})

describe('intervalForSemitones', () => {
  it('picks E flat over D sharp when moving C major up three semitones', () => {
    expect(intervalForSemitones(3, 0)).toEqual({ steps: 2, semitones: 3 })
  })

  it('breaks the six accidentals tie by direction', () => {
    expect(transposeKey(0, intervalForSemitones(6, 0))).toBe(6)
    expect(transposeKey(0, intervalForSemitones(-6, 0))).toBe(-6)
  })

  it('handles whole octaves and beyond', () => {
    expect(intervalForSemitones(12)).toEqual({ steps: 7, semitones: 12 })
    expect(intervalForSemitones(-14)).toEqual({ steps: -8, semitones: -14 })
  })

  it('never produces a key with more than six accidentals', () => {
    for (const key of KEYS) {
      for (let s = -11; s <= 11; s++) {
        if (s === 0) continue
        const iv = intervalForSemitones(s, key)
        expect(iv.semitones).toBe(s)
        expect(Math.abs(key + fifthsOf(iv))).toBeLessThanOrEqual(6)
      }
    }
  })
})

describe('keys', () => {
  it('respells a key that would need more than seven accidentals', () => {
    const upMajorThird = { steps: 2, semitones: 4 }
    // E major (4 sharps) up a major third is G sharp (8 sharps): use A flat.
    expect(transposeKey(4, upMajorThird)).toBe(-4)
    expect(intervalInKey(upMajorThird, 4)).toEqual({ steps: 3, semitones: 4 })
  })
})

describe('note names', () => {
  it('maps the line of fifths both ways', () => {
    for (let f = -15; f <= 19; f++) {
      const n = noteFromFifths(f)
      expect(noteFifths(n.step, n.alter)).toBe(f)
    }
  })

  it('transposes a chord root', () => {
    const upMinorThird = { steps: 2, semitones: 3 }
    expect(transposeNoteName('E', 0, upMinorThird)).toEqual({ step: 'G', alter: 0 })
    expect(transposeNoteName('A', 0, upMinorThird)).toEqual({ step: 'C', alter: 0 })
  })
})
