/** The questions below the start of the main page. */
import { PDF_SERVICE } from '../../core/pdfService'

const PDF = Boolean(PDF_SERVICE)

const QUESTIONS: [question: string, answer: string][] = [
  [
    'What can I open?',
    PDF
      ? 'PDF, MuseScore and MusicXML scores. PDFs can have up to 12 pages.'
      : 'MuseScore and MusicXML scores. PDFs cannot be opened yet.',
  ],
  ['Is it free?', 'Yes. There is no account and nothing to buy.'],
  ['What can I download?', 'MusicXML, MXL, PDF, MIDI, and MuseScore if you opened a MuseScore file.'],
  ...(PDF
    ? ([['Is reading a PDF accurate?', 'Not always. Compare the result with your original.']] satisfies [
        string,
        string,
      ][])
    : []),
]

export function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-title" className="mx-auto w-full max-w-2xl px-5 py-16">
      <h2 id="faq-title" className="text-2xl font-bold tracking-tight sm:text-3xl">
        FAQ
      </h2>
      <div className="mt-4">
        {QUESTIONS.map(([question, answer]) => (
          <details key={question} className="question">
            <summary>{question}</summary>
            <p>{answer}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
