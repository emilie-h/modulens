/** The one place archives are unpacked, so every format gets the same limits. */
import { unzipSync } from 'fflate'
import { ScoreError } from './musicxml/xml'

/** Cap on unpacked size, to stop "zip bombs" from freezing the browser. */
export const MAX_UNPACKED_BYTES = 40 * 1024 * 1024
/** Real scores hold a handful of files. */
const MAX_ENTRIES = 1000

export function safeUnzip(
  bytes: Uint8Array,
  damagedMessage: string,
  wanted: (name: string) => boolean = () => true,
): Record<string, Uint8Array> {
  let entries = 0
  let total = 0
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        entries += 1
        if (entries > MAX_ENTRIES) throw new ScoreError('This archive holds too many files.')
        if (!wanted(file.name)) return false
        // The file itself declares these sizes. Uncompressed entries are copied by
        // `size`, and compressed ones unpack to at most `originalSize`, so count
        // the larger of the two.
        total += Math.max(file.size, file.originalSize)
        if (total > MAX_UNPACKED_BYTES) throw new ScoreError('This file unpacks to too much data.')
        return true
      },
    })
  } catch (error) {
    if (error instanceof ScoreError) throw error
    throw new ScoreError(damagedMessage)
  }
}
