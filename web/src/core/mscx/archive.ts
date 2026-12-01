/** Reading and rewriting .mscz files, which are ZIP archives. */
import { strToU8, zipSync } from 'fflate'
import type { Transposed } from '../document'
import { decodeText } from '../musicxml/load'
import { ScoreError, descendants, parseXml } from '../musicxml/xml'
import type { Interval } from '../transpose/interval'
import { safeUnzip } from '../zip'
import { mscxToMusicXml } from './toMusicXml'
import { transposeMscx } from './transpose'

interface Archive {
  files: Record<string, Uint8Array>
  /** The main score; other .mscx entries are linked parts. */
  main: string
}

function openArchive(bytes: Uint8Array): Archive {
  const files = safeUnzip(bytes, 'This .mscz file could not be opened. It may be damaged.')

  let main: string | null | undefined
  const container = files['META-INF/container.xml']
  if (container) {
    main = descendants(parseXml(decodeText(container)), 'rootfile')
      .map((r) => r.getAttribute('full-path'))
      .find((path) => path?.endsWith('.mscx'))
  }
  main ??= Object.keys(files).find((n) => n.endsWith('.mscx') && !n.includes('/'))
  if (!main || !files[main]) throw new ScoreError('No score was found inside this .mscz file.')
  return { files, main }
}

export function loadMscz(extension: '.mscz' | '.mscx', bytes: Uint8Array) {
  const archive = extension === '.mscz' ? openArchive(bytes) : undefined
  const source = decodeText(archive ? archive.files[archive.main] : bytes)

  function transpose(interval: Interval): Transposed {
    const main = transposeMscx(source, interval)
    const preview = mscxToMusicXml(main.xml)
    const warnings = new Set([...main.warnings, ...preview.warnings])

    let output: Uint8Array
    if (!archive) {
      output = strToU8(main.xml)
    } else {
      const files = { ...archive.files }
      for (const name of Object.keys(files)) {
        if (!name.endsWith('.mscx')) continue
        if (name === archive.main) {
          files[name] = strToU8(main.xml)
        } else {
          const part = transposeMscx(decodeText(files[name]), interval)
          part.warnings.forEach((w) => warnings.add(w))
          files[name] = strToU8(part.xml)
        }
      }
      output = zipSync(files)
    }
    return {
      musicXml: preview.xml,
      warnings: [...warnings],
      museScore: { bytes: output, extension },
    }
  }

  return { transpose }
}
