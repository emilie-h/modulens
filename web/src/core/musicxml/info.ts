import { isKeySignature } from '../transpose/interval'
import { parseScore } from './transpose'
import { child, childText, children, descendants } from './xml'

export interface ScoreInfo {
  title?: string
  parts: string[]
  measures: number
  /** Key signature at the start, as written: -7 (flats) to 7 (sharps). */
  fifths: number
  mode: 'major' | 'minor'
}

export function readScoreInfo(xml: string): ScoreInfo {
  const doc = parseScore(xml)
  const root = doc.documentElement!
  const parts = children(root, 'part')
  if (parts.length === 0) throw new Error('no parts')

  const work = child(root, 'work')
  const title = (work && childText(work, 'work-title')) || childText(root, 'movement-title')

  const names = descendants(root, 'score-part').map(
    (p, i) => childText(p, 'part-name') || `Part ${i + 1}`,
  )

  // The first key signature of the first part that has one.
  const key = parts.flatMap((p) => descendants(p, 'key')).find((k) => child(k, 'fifths'))

  const fifths = key ? Number(childText(key, 'fifths')) : 0

  return {
    title: title || undefined,
    parts: names,
    measures: children(parts[0], 'measure').length,
    fifths: isKeySignature(fifths) ? fifths : 0,
    mode: key && childText(key, 'mode') === 'minor' ? 'minor' : 'major',
  }
}
