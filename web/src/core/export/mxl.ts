/** Writes compressed MusicXML (.mxl). */
import { strToU8, zipSync } from 'fflate'

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container><rootfiles><rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>`

export function toMxl(musicXml: string): Uint8Array<ArrayBuffer> {
  return zipSync({
    // The format asks for this entry to come first and to be stored uncompressed.
    mimetype: [strToU8('application/vnd.recordare.musicxml'), { level: 0 }],
    'META-INF/container.xml': strToU8(CONTAINER),
    'score.musicxml': strToU8(musicXml),
  }) as Uint8Array<ArrayBuffer>
}
