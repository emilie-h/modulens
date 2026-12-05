/**
 * The privacy policy and terms of use. They describe what the app and the service
 * really do (server/, infra/): change them together.
 */
import { useState, type ReactNode } from 'react'
import { BOT_CHECK } from '../../core/botCheck'
import { PDF_SERVICE, PDF_STORAGE } from '../../core/pdfService'

const SOURCE_URL = 'https://github.com/emilie-h/modulens'
const TURNSTILE_PRIVACY_URL = 'https://www.cloudflare.com/turnstile-privacy-policy/'
// Encoded, so that programs collecting addresses from the code or the built site pass over it.
const ENCODED_EMAIL = 'YnJlc3NvdWRlbWlsaWVAaWsubWU='

type Part = [heading: string, text: ReactNode]

/** Shown only on request: programs that collect addresses from pages rarely press buttons. */
function Email() {
  const [email, setEmail] = useState('')
  if (!email) {
    return (
      <button type="button" className="text-link cursor-pointer" onClick={() => setEmail(atob(ENCODED_EMAIL))}>
        show email address
      </button>
    )
  }
  return (
    <a className="text-link" href={`mailto:${email}`}>
      {email}
    </a>
  )
}

// What Article 13 of the GDPR asks to be told, and no more.
const PRIVACY: Part[] = [
  [
    'Who is responsible',
    <>
      Modulens is a non-commercial project run by emilie-h. Contact:{' '}
      <Email />
    </>,
  ],
  [
    'What we process and why',
    `Your IP address and similar technical data are processed to deliver the site, keep it secure and prevent abuse (our legitimate interest). ${
      PDF_SERVICE
        ? 'PDF files you upload are processed to convert them, as you request. Other files stay on your device.'
        : 'Your files stay on your device.'
    }`,
  ],
  [
    'Who receives it',
    <>
      Our hosting provider, which processes it for us.{' '}
      {BOT_CHECK && (
        <>
          On the start page and before a PDF upload, Cloudflare checks that you are not a robot,
          and receives your IP address and technical data about your browser (
          <a className="text-link" href={TURNSTILE_PRIVACY_URL} rel="noreferrer">
            Turnstile privacy notice
          </a>
          ).{' '}
        </>
      )}
      Where data leaves the EU or EEA, it is protected by safeguards the GDPR recognises, such as
      standard contractual clauses. We do not sell your data.
    </>,
  ],
  [
    'How long it is kept',
    PDF_STORAGE
      ? 'We keep no website access logs. An uploaded PDF is deleted once converted. Results and technical records are deleted within about a week.'
      : 'We keep no website access logs.',
  ],
  [
    'Your rights',
    'You may ask to access, correct, delete or receive your data, or to restrict or object to its processing. You may also complain to a data protection authority.',
  ],
  ['Cookies', 'Modulens uses no cookies, analytics or tracking.'],
]

const TERMS: Part[] = [
  [
    'Your scores',
    'Only open music you have the right to copy and arrange. You are responsible for what you open and share.',
  ],
  [
    'No guarantee',
    'Modulens is provided as it is, without warranty. Results can contain mistakes, so keep your original files. The service may be limited, changed or stopped at any time.',
  ],
  [
    'Open source',
    `Modulens is free software under the GNU AGPL v3.0. Its source code and licence are at ${SOURCE_URL}.`,
  ],
]

const POLICIES = {
  '#privacy': { title: 'Privacy Policy', parts: PRIVACY },
  '#terms': { title: 'Terms of Use', parts: TERMS },
}

export type PolicyId = keyof typeof POLICIES

export const isPolicy = (hash: string): hash is PolicyId => Object.hasOwn(POLICIES, hash)

export function PolicyPage({ id }: { id: PolicyId }) {
  const { title, parts } = POLICIES[id]
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-12">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      {parts.map(([heading, text]) => (
        <section key={heading} className="mt-8">
          <h2 className="font-semibold">{heading}</h2>
          <p className="mt-2 break-words text-muted">{text}</p>
        </section>
      ))}
    </main>
  )
}
