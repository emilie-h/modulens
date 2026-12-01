/** Turn an uploaded .musicxml, .xml or .mxl file into MusicXML text. */
import { safeUnzip } from '../zip'
import { ScoreError, descendants, parseXml } from './xml'

export const MAX_FILE_BYTES = 10 * 1024 * 1024

export const ACCEPTED_EXTENSIONS = ['.musicxml', '.xml', '.mxl']

const extensionOf = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase()

export function loadMusicXml(name: string, bytes: Uint8Array): string {
  const extension = extensionOf(name)
  if (extension === '.pdf') {
    throw new ScoreError('PDF support is not ready yet. For now, use a MusicXML file.')
  }
  if (!ACCEPTED_EXTENSIONS.includes(extension)) {
    throw new ScoreError('Unsupported file type. Use .mscz, .mscx, .musicxml, .mxl or .xml.')
  }
  if (bytes.length > MAX_FILE_BYTES) {
    throw new ScoreError('This file is larger than 10 MB.')
  }
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b
  return isZip ? readArchive(bytes) : decodeText(bytes)
}

const DECLARED_ENCODING = /^(<\?xml[^>]*?encoding\s*=\s*["'])([^"']+)(["'])/

function detectEncoding(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  // The XML declaration is plain ASCII in every other encoding we accept.
  const head = String.fromCharCode(...bytes.subarray(0, 200)).replace(/^\xEF\xBB\xBF/, '')
  const declared = DECLARED_ENCODING.exec(head)?.[2].toLowerCase()
  return declared && !declared.startsWith('utf') ? declared : 'utf-8'
}

export function decodeText(bytes: Uint8Array): string {
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(detectEncoding(bytes))
  } catch {
    throw new ScoreError('This file uses a text encoding that is not supported.')
  }
  // Downloads are always saved as UTF-8, so the declaration must say so.
  return decoder.decode(bytes).replace(DECLARED_ENCODING, '$1UTF-8$3')
}

function readArchive(bytes: Uint8Array): string {
  const files = safeUnzip(bytes, 'This .mxl file could not be opened. It may be damaged.', (name) =>
    /\.(xml|musicxml)$/i.test(name),
  )

  const container = files['META-INF/container.xml']
  let path: string | null | undefined
  if (container) {
    path = descendants(parseXml(decodeText(container)), 'rootfile')[0]?.getAttribute('full-path')
  }
  path ??= Object.keys(files).find((n) => !n.startsWith('META-INF/'))
  const score = path ? files[path] : undefined
  if (!score) throw new ScoreError('No score was found inside this .mxl file.')
  return decodeText(score)
}
