/**
 * Cloudflare Turnstile, which tells people from robots before a PDF is uploaded. The service
 * has Cloudflare confirm the token (server/app/turnstile.py).
 *
 * The widget sits on the start page, so that the check is usually passed before a file is
 * chosen. Its token is kept here until a PDF needs it.
 */
import { PDF_STORAGE } from './pdfService'

const SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? ''

/** A build asks for the check when it has a widget's site key, for the service on AWS Lambda. */
export const BOT_CHECK = Boolean(PDF_STORAGE && SITE_KEY)

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
/** Cloudflare accepts a token for five minutes: this leaves time to send it. */
const TOKEN_MILLISECONDS = 280 * 1000

let spare: { token: string; since: number } | undefined

export function keepToken(token: string, now = Date.now()): void {
  spare = { token, since: now }
}

/** The token of a check passed recently, if there is one. Each works once. */
export function takeToken(now = Date.now()): string | undefined {
  const found = spare
  spare = undefined
  return found && now - found.since < TOKEN_MILLISECONDS ? found.token : undefined
}

interface Turnstile {
  render: (box: HTMLElement, options: Record<string, unknown>) => string
  remove: (widget: string) => void
}

declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

let loading: Promise<Turnstile> | undefined

function load(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      script.remove()
      loading = undefined // try again next time
      reject(new Error('Turnstile did not load.'))
    }
    script.src = SCRIPT
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : fail())
    script.onerror = fail
    document.head.append(script)
  })
  return loading
}

export interface CheckEvents {
  onToken: (token: string) => void
  /** The widget could not be loaded, or failed. */
  onProblem: (message: string) => void
}

const NOT_LOADED =
  'The robot check could not load. Allow challenges.cloudflare.com in your browser, then try again.'
const NOT_PASSED = 'The robot check was not passed. Try again.'

/** Puts the widget in `box`. Returns what takes it away again. */
export function showCheck(box: HTMLElement, { onToken, onProblem }: CheckEvents): () => void {
  let widget: string | undefined
  let removed = false
  load().then(
    (turnstile) => {
      if (removed) return
      widget = turnstile.render(box, {
        sitekey: SITE_KEY,
        action: 'pdf-upload', // the service accepts no other
        theme: 'dark',
        callback: onToken, // again whenever an old token is replaced
        'error-callback': () => onProblem(NOT_PASSED),
        'unsupported-callback': () => onProblem(NOT_PASSED),
      })
    },
    () => {
      if (!removed) onProblem(NOT_LOADED)
    },
  )
  return () => {
    removed = true
    if (widget !== undefined) window.turnstile?.remove(widget)
  }
}
