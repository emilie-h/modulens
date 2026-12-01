/** A short original phrase, used as the built-in sample score. */

const DURATIONS = { eighth: 1, quarter: 2, half: 4, whole: 8 }

type NoteSpec = [pitch: string, type: keyof typeof DURATIONS, word: string]
type Chord = [root: string, kind: string, suffix: string]

const BARS: { chord: Chord; notes: NoteSpec[] }[] = [
  { chord: ['C', 'major', ''], notes: [['E4', 'quarter', 'Morn-'], ['G4', 'quarter', 'ing'], ['C5', 'half', 'light']] },
  { chord: ['A', 'minor', 'm'], notes: [['B4', 'quarter', 'on'], ['A4', 'quarter', 'the'], ['E4', 'half', 'sea,']] },
  { chord: ['F', 'major', ''], notes: [['F4', 'eighth', 'ev-'], ['G4', 'eighth', 'ery'], ['A4', 'quarter', 'wave'], ['C5', 'quarter', 'a'], ['A4', 'quarter', 'new']] },
  { chord: ['G', 'dominant', '7'], notes: [['G4', 'whole', 'song.']] },
  { chord: ['C', 'major', ''], notes: [['E4', 'quarter', 'Sing'], ['G4', 'quarter', 'it'], ['E5', 'half', 'high,']] },
  { chord: ['A', 'minor', 'm'], notes: [['D5', 'quarter', 'sing'], ['C5', 'quarter', 'it'], ['A4', 'half', 'low,']] },
  { chord: ['G', 'dominant', '7'], notes: [['B4', 'quarter', 'car-'], ['D5', 'quarter', 'ry'], ['F4', 'quarter', 'me'], ['D4', 'quarter', 'a-']] },
  { chord: ['C', 'major', ''], notes: [['C4', 'whole', 'long.']] },
]

function barXml(bar: (typeof BARS)[number], index: number): string {
  const [root, kind, suffix] = bar.chord
  const attributes =
    index === 0
      ? '<attributes><divisions>2</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>'
      : ''
  const harmony = `<harmony><root><root-step>${root}</root-step></root><kind text="${suffix}">${kind}</kind></harmony>`
  const notes = bar.notes
    .map(([pitch, type, word], i) => {
      // Eighth notes come in pairs here, so each pair shares a beam.
      const beam =
        type === 'eighth'
          ? `<beam number="1">${bar.notes[i + 1]?.[1] === 'eighth' ? 'begin' : 'end'}</beam>`
          : ''
      return `<note><pitch><step>${pitch[0]}</step><octave>${pitch[1]}</octave></pitch><duration>${DURATIONS[type]}</duration><voice>1</voice><type>${type}</type>${beam}<lyric><text>${word}</text></lyric></note>`
    })
    .join('')
  const end =
    index === BARS.length - 1
      ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>'
      : ''
  return `<measure number="${index + 1}">${attributes}${harmony}${notes}${end}</measure>`
}

export const SAMPLE_SCORE = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
<work><work-title>Morning Light (sample)</work-title></work>
<part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list>
<part id="P1">${BARS.map(barXml).join('')}</part>
</score-partwise>`
