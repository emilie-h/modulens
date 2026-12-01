import { noteFromFifths } from './transpose/interval'

export type Mode = 'major' | 'minor'

const SIGNS: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' }

export function keyName(fifths: number, mode: Mode): string {
  // A minor key's tonic sits three places further round the circle of fifths.
  const { step, alter } = noteFromFifths(mode === 'minor' ? fifths + 3 : fifths)
  return `${step}${SIGNS[alter]} ${mode}`
}

export function keySignature(fifths: number): string {
  if (fifths === 0) return 'no sharps or flats'
  const count = Math.abs(fifths)
  const word = fifths > 0 ? 'sharp' : 'flat'
  return `${count} ${word}${count > 1 ? 's' : ''}`
}
