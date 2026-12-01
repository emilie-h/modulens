/**
 * Which accidentals must be printed beside notes after transposing. Shared by
 * every score format.
 *
 * Each bar is replayed twice, in the old key and the new one, tracking the
 * alteration already in force for every line and space.
 */
import { STEPS, transposeKey, type Interval, type Pitch, type Step } from './interval'

const SHARP_ORDER: Step[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B']

/** How a key signature alters a note name: -1, 0 or 1. */
export function keyAlter(fifths: number, step: Step): number {
  if (!STEPS.includes(step)) return 0
  const index = SHARP_ORDER.indexOf(step)
  return Math.floor((fifths - index + 6) / 7) + 0
}

export interface AccidentalQuery {
  staff: number
  source: Pitch
  target: Pitch
  /** Key signature in force in the original at this note. */
  sourceKey: number
  /** The original printed an accidental here. */
  printed: boolean
  /** This note is the second end of a tie. */
  tiedFromPrevious: boolean
}

/** Use one tracker per bar, and feed it the notes in the order they sound. */
export function accidentalTracker(interval: Interval) {
  const sourceState = new Map<string, number>()
  const targetState = new Map<string, number>()

  return function shouldPrint(query: AccidentalQuery): boolean {
    const { source, target, sourceKey, printed, tiedFromPrevious, staff } = query
    const targetKey = transposeKey(sourceKey, interval)
    const sourceSlot = `${staff}:${source.step}${source.octave}`
    const targetSlot = `${staff}:${target.step}${target.octave}`
    const sourceExpected = sourceState.get(sourceSlot) ?? keyAlter(sourceKey, source.step)
    const targetExpected = targetState.get(targetSlot) ?? keyAlter(targetKey, target.step)

    const wasNeeded = !tiedFromPrevious && source.alter !== sourceExpected
    const isNeeded = !tiedFromPrevious && target.alter !== targetExpected
    // A courtesy accidental is one the editor printed without being required.
    const isCourtesy = printed && !wasNeeded

    // A tied note carries its alteration over without establishing it anew.
    if (!tiedFromPrevious) {
      sourceState.set(sourceSlot, source.alter)
      targetState.set(targetSlot, target.alter)
    }
    return isNeeded || isCourtesy
  }
}
