/**
 * Pitch, key and interval arithmetic. Pure functions shared by every score format.
 *
 * An interval needs two numbers to keep spelling right: `steps` (letter names
 * moved) and `semitones`. C→D♯ and C→E♭ sound the same but differ in `steps`.
 */

export const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const
export type Step = (typeof STEPS)[number]

const NATURAL_SEMITONES = [0, 2, 4, 5, 7, 9, 11]
/** Position of each natural letter (C..B) on the circle of fifths, with C = 0. */
const NATURAL_FIFTHS = [0, 2, 4, -1, 1, 3, 5]

export interface Pitch {
  step: Step
  /** -2 (double flat) to +2 (double sharp). */
  alter: number
  /** Scientific octave: middle C is C4. */
  octave: number
}

export interface Interval {
  steps: number
  semitones: number
}

export type Direction = 'up' | 'down'

export const UNISON: Interval = { steps: 0, semitones: 0 }

/*
 * Score files are untrusted. Numbers read from them must pass these checks, since
 * the loops below never end when given something like 1e999.
 */
export const isKeySignature = (fifths: number) =>
  Number.isInteger(fifths) && Math.abs(fifths) <= 14

export const isAlter = (alter: number) => Number.isInteger(alter) && Math.abs(alter) <= 2

export const isOctave = (octave: number) => Number.isInteger(octave) && octave >= -2 && octave <= 12

const mod = (n: number, m: number) => ((n % m) + m) % m
/** Adding 0 turns -0 into 0, which keeps equality checks predictable. */
const tidy = (n: number) => n + 0

export function midiOf(p: Pitch): number {
  return (p.octave + 1) * 12 + NATURAL_SEMITONES[STEPS.indexOf(p.step)] + p.alter
}

/** How far the interval moves a key along the circle of fifths. */
export function fifthsOf(iv: Interval): number {
  return tidy(7 * iv.semitones - 12 * iv.steps)
}

/** Line-of-fifths position of a note name: C = 0, G = 1, F = -1, F♯ = 6. */
export function noteFifths(step: Step, alter: number): number {
  return NATURAL_FIFTHS[STEPS.indexOf(step)] + 7 * alter
}

export function noteFromFifths(fifths: number): { step: Step; alter: number } {
  const alter = Math.floor((fifths + 1) / 7)
  const natural = fifths - 7 * alter
  return { step: STEPS[NATURAL_FIFTHS.indexOf(natural)], alter: tidy(alter) }
}

/**
 * The interval that moves a key by `fifths` places, in the given direction.
 * With no change of pitch class (same key, or C♯→D♭) the result stays within
 * the same register in either direction.
 */
export function intervalForFifths(fifths: number, direction: Direction): Interval {
  const pitchClass = mod(7 * fifths, 12)
  let semitones = pitchClass
  if (direction === 'down' && pitchClass !== 0) semitones -= 12
  // `steps` is fixed modulo 7; pick the octave that best matches the semitones.
  const base = mod(4 * fifths, 7)
  const steps = base + 7 * Math.round(((semitones * 7) / 12 - base) / 7)
  return { steps: tidy(steps), semitones: tidy(semitones) }
}

export function intervalForKeys(
  fromFifths: number,
  toFifths: number,
  direction: Direction,
): Interval {
  return intervalForFifths(toFifths - fromFifths, direction)
}

/**
 * The best spelling for "move by N semitones": the one giving the key with the
 * fewest accidentals, starting from `sourceFifths`. A tie (six sharps or six
 * flats) goes to sharps when moving up and flats when moving down.
 */
export function intervalForSemitones(semitones: number, sourceFifths = 0): Interval {
  const octaves = Math.trunc(semitones / 12)
  const rest = semitones - 12 * octaves
  if (rest === 0) return { steps: tidy(7 * octaves), semitones: tidy(semitones) }

  const direction: Direction = rest > 0 ? 'up' : 'down'
  const base = mod(7 * rest, 12)
  const preferred = direction === 'up' ? 1 : -1
  const best = [base - 12, base, base + 12].sort((a, b) => {
    const sizeA = Math.abs(sourceFifths + a)
    const sizeB = Math.abs(sourceFifths + b)
    return sizeA - sizeB || preferred * (sourceFifths + b - (sourceFifths + a))
  })[0]
  return addOctaves(intervalForFifths(best, direction), octaves)
}

export function addOctaves(iv: Interval, octaves: number): Interval {
  return {
    steps: tidy(iv.steps + 7 * octaves),
    semitones: tidy(iv.semitones + 12 * octaves),
  }
}

/**
 * The interval to use inside a passage written in `sourceFifths`. If the plain
 * result would need more than 7 sharps or flats, respell the whole passage
 * enharmonically (G♯ major becomes A♭ major). The sound is unchanged.
 */
export function intervalInKey(iv: Interval, sourceFifths: number): Interval {
  // A backstop in case a caller skipped the check: fail rather than loop forever.
  if (!(Math.abs(sourceFifths) <= 100)) throw new RangeError('key signature out of range')
  let { steps } = iv
  let target = sourceFifths + fifthsOf(iv)
  while (target > 7) {
    steps += 1
    target -= 12
  }
  while (target < -7) {
    steps -= 1
    target += 12
  }
  return { steps: tidy(steps), semitones: iv.semitones }
}

export function transposeKey(sourceFifths: number, iv: Interval): number {
  return tidy(sourceFifths + fifthsOf(intervalInKey(iv, sourceFifths)))
}

export function transposePitch(p: Pitch, iv: Interval): Pitch {
  const midi = midiOf(p) + iv.semitones
  let diatonic = p.octave * 7 + STEPS.indexOf(p.step) + iv.steps
  if (!(Math.abs(midi) <= 1000 && Math.abs(diatonic) <= 1000)) {
    throw new RangeError('pitch out of range')
  }

  for (;;) {
    const step = STEPS[mod(diatonic, 7)]
    const octave = Math.floor(diatonic / 7)
    const alter = midi - midiOf({ step, alter: 0, octave })
    if (alter > 2) diatonic += 1
    else if (alter < -2) diatonic -= 1
    else return { step, alter: tidy(alter), octave }
  }
}

/** Transpose a note name with no octave, such as a chord root or bass note. */
export function transposeNoteName(
  step: Step,
  alter: number,
  iv: Interval,
): { step: Step; alter: number } {
  const { step: s, alter: a } = transposePitch({ step, alter, octave: 4 }, iv)
  return { step: s, alter: a }
}
