/**
 * One interface for every input format: load a file, then transpose it as often
 * as needed. New formats plug in here.
 */
import { loadMscz } from './mscx/archive'
import { readScoreInfo, type ScoreInfo } from './musicxml/info'
import { ACCEPTED_EXTENSIONS, MAX_FILE_BYTES, loadMusicXml } from './musicxml/load'
import { transposeMusicXml } from './musicxml/transpose'
import { ScoreError } from './musicxml/xml'
import type { Interval } from './transpose/interval'

export const SUPPORTED_EXTENSIONS = ['.mscz', '.mscx', ...ACCEPTED_EXTENSIONS]

export interface Transposed {
  musicXml: string
  warnings: string[]
  /** Present for MuseScore input: the original file with only the music changed. */
  museScore?: { bytes: Uint8Array; extension: '.mscz' | '.mscx' }
}

export interface ScoreDocument {
  format: 'MusicXML' | 'MuseScore'
  fileName: string
  /** The untouched score as MusicXML, used for the "Original" preview. */
  musicXml: string
  info: ScoreInfo
  /** Always computed from the original, so changes never pile up. */
  transpose(interval: Interval): Transposed
}

export function loadDocument(fileName: string, bytes: Uint8Array): ScoreDocument {
  if (bytes.length > MAX_FILE_BYTES) throw new ScoreError('This file is larger than 10 MB.')
  const extension = fileName.slice(fileName.lastIndexOf('.')).toLowerCase()

  if (extension === '.mscz' || extension === '.mscx') {
    const museScore = loadMscz(extension, bytes)
    const original = museScore.transpose({ steps: 0, semitones: 0 })
    return {
      format: 'MuseScore',
      fileName,
      musicXml: original.musicXml,
      info: readScoreInfo(original.musicXml),
      transpose: museScore.transpose,
    }
  }

  const musicXml = loadMusicXml(fileName, bytes)
  return {
    format: 'MusicXML',
    fileName,
    musicXml,
    info: readScoreInfo(musicXml),
    transpose: (interval) => {
      const { xml, warnings } = transposeMusicXml(musicXml, interval)
      return { musicXml: xml, warnings }
    },
  }
}
