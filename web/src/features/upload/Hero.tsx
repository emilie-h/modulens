import { useRef } from 'react'
import { BOT_CHECK, keepToken } from '../../core/botCheck'
import { SUPPORTED_EXTENSIONS } from '../../core/document'
import { PDF_SERVICE } from '../../core/pdfService'
import { BotCheck } from './BotCheck'
import { Playhead } from './Playhead'

const ACCEPTED = PDF_SERVICE ? ['.pdf', ...SUPPORTED_EXTENSIONS] : SUPPORTED_EXTENSIONS

interface Props {
  dragging: boolean
  onFile: (file: File) => void
  onSample: () => void
}

export function Hero({ dragging, onFile, onSample }: Props) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <div className="hero">
      <div className="mx-auto w-full max-w-4xl px-5 pt-10 text-center sm:pt-14">
        <h1 className="text-5xl leading-[1.05] font-extrabold tracking-tight text-balance sm:text-7xl lg:text-8xl">
          Play every score{' '}
          <span className="block">
            in <span className="text-accent">any key.</span>
          </span>
        </h1>
        <p className="mx-auto mt-6 max-w-2xl text-lg text-muted sm:text-2xl">
          {PDF_SERVICE
            ? 'Transpose PDF, MuseScore and MusicXML scores.'
            : 'Transpose MuseScore and MusicXML files in your browser.'}
        </p>
        <input
          ref={input}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a score file"
          accept={ACCEPTED.join(',')}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) onFile(file)
            e.target.value = ''
          }}
        />
        {/* Clicking the zone opens the file picker; the button below does it for keyboards. */}
        <div
          data-testid="drop-zone"
          data-dragging={dragging}
          className="drop-zone mt-9"
          onClick={() => input.current?.click()}
        >
          <span aria-hidden="true" className="drop-icon">
            ↑
          </span>
          <p className="mt-3 text-xl font-semibold sm:text-2xl">
            {dragging ? 'Drop to open this score' : 'Drag and drop your score here'}
          </p>
          <p className="mt-1 text-sm text-muted">or click to choose a file</p>
          <p className="mt-5 text-sm text-muted/80">
            {PDF_SERVICE
              ? '.pdf (up to 20 MB and 12 pages), .mscz, .mscx, .musicxml, .mxl or .xml (up to 10 MB)'
              : '.mscz, .mscx, .musicxml, .mxl or .xml, up to 10 MB. No PDF yet.'}
          </p>
        </div>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button type="button" className="primary-button px-8 py-4" onClick={() => input.current?.click()}>
            Upload a score
          </button>
          <button type="button" className="ghost-button px-8 py-4 font-semibold" onClick={onSample}>
            Try the sample <span aria-hidden="true" className="ml-2">→</span>
          </button>
        </div>
        {/* A problem here is told when a PDF is chosen: other files do without the check. */}
        {BOT_CHECK && (
          <div className="mt-6">
            <BotCheck onToken={keepToken} onProblem={() => {}} />
          </div>
        )}
      </div>
      <Playhead />
    </div>
  )
}
