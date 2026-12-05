/**
 * Cloudflare Turnstile, which tells people from robots before a PDF is uploaded. The service
 * has Cloudflare confirm the token (server/app/turnstile.py).
 *
 * Nothing is loaded from Cloudflare until someone opens a PDF.
 */
import { ScoreError } from './musicxml/xml'
import { PDF_STORAGE } from './pdfService'

const SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? ''

/** A build asks for the check when it has a widget's site key, for the service on AWS Lambda. */
export const BOT_CHECK = Boolean(PDF_STORAGE && SITE_KEY)

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
/** Time to load the widget and, if it asks, to tick its box. */
const TIMEOUT_MILLISECONDS = 2 * 60 * 1000
const NOT_LOADED =
  'The robot check could not load. Allow challenges.cloudflare.com in your browser, then try again.'
const NOT_PASSED = 'The robot check was not passed. Try again.'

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
      loading = undefined // try again with the next file
      reject(new ScoreError(NOT_LOADED))
    }
    script.src = SCRIPT
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : fail())
    script.onerror = fail
    document.head.append(script)
  })
  return loading
}

/** Shows the widget, which stays out of sight unless it wants a click, and returns its token. */
export function requestToken(signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const box = document.createElement('div')
    box.className = 'bot-check'
    let widget: string | undefined
    let over = false

    const finish = (settle: () => void) => {
      if (over) return
      over = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (widget !== undefined) window.turnstile?.remove(widget)
      box.remove()
      settle()
    }
    const fail = (problem: unknown) => finish(() => reject(problem))
    const abort = () => fail(signal.reason)
    const timer = setTimeout(() => fail(new ScoreError(NOT_PASSED)), TIMEOUT_MILLISECONDS)
    signal.addEventListener('abort', abort, { once: true })

    load().then((turnstile) => {
      if (over) return
      document.body.append(box)
      widget = turnstile.render(box, {
        sitekey: SITE_KEY,
        action: 'pdf-upload', // the service accepts no other
        appearance: 'interaction-only',
        theme: 'dark',
        callback: (token: string) => finish(() => resolve(token)),
        'error-callback': () => fail(new ScoreError(NOT_PASSED)),
        'timeout-callback': () => fail(new ScoreError(NOT_PASSED)),
        'unsupported-callback': () => fail(new ScoreError(NOT_PASSED)),
      })
    }, fail)
  })
}
