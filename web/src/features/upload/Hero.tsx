import { useRef } from 'react'
import { SUPPORTED_EXTENSIONS } from '../../core/document'
import { Playhead } from './Playhead'

interface Props {
  dragging: boolean
  onFile: (file: File) => void
  onSample: () => void
}

export function Hero({ dragging, onFile, onSample }: Props) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <div className={`hero ${dragging ? 'ring-4 ring-accent ring-inset' : ''}`}>
      <Playhead />
      <div className="relative mx-auto max-w-4xl px-5 pt-20 text-center sm:pt-28">
        <h1 className="text-5xl leading-[1.05] font-extrabold tracking-tight text-balance sm:text-7xl lg:text-8xl">
          Play every score{' '}
          <span className="block">
            in <span className="text-accent">any key.</span>
          </span>
        </h1>
        <p className="mx-auto mt-7 max-w-2xl text-lg text-muted sm:text-2xl">
          Transpose MuseScore and MusicXML files in your browser.
        </p>
        <input
          ref={input}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label="Choose a score file"
          accept={SUPPORTED_EXTENSIONS.join(',')}
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) onFile(file)
            e.target.value = ''
          }}
        />
        <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
          <button
            type="button"
            className="primary-button px-10 py-5 text-lg"
            onClick={() => input.current?.click()}
          >
            Upload a score <span aria-hidden="true" className="ml-2">↑</span>
          </button>
          <button type="button" className="ghost-button px-10 py-5 text-lg font-semibold" onClick={onSample}>
            Try the sample <span aria-hidden="true" className="ml-2">→</span>
          </button>
        </div>
        <p className="mt-5 text-sm text-muted/80">
          {dragging
            ? 'Drop to open this score'
            : 'Or drop a file anywhere: .mscz, .mscx, .musicxml, .mxl or .xml, up to 10 MB. No PDF yet.'}
        </p>
      </div>
    </div>
  )
}
