/**
 * The Content Security Policy asks for Trusted Types (vite.config.ts): the browser refuses
 * text as HTML or script, and loads a script or a worker only from an address that passes here.
 * Browsers without Trusted Types skip all of this.
 */

/** The only other site a script may come from: the robot check (botCheck.ts). */
const BOT_CHECK_ORIGIN = 'https://challenges.cloudflare.com'

export function allowedScript(address: string, page: string): string {
  const { origin } = new URL(address, page)
  if (origin === new URL(page).origin || origin === BOT_CHECK_ORIGIN) return address
  throw new TypeError(`Refused to load a script from ${origin}`)
}

interface Factory {
  createPolicy: (name: 'default', rules: { createScriptURL: (address: string) => string }) => unknown
}

/** "default" is the policy the browser applies by itself. It has no way to make HTML or code. */
export function startTrustedTypes(): void {
  const factory = (globalThis as { trustedTypes?: Factory }).trustedTypes
  factory?.createPolicy('default', {
    createScriptURL: (address) => allowedScript(address, location.href),
  })
}
