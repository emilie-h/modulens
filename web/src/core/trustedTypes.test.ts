import { expect, it } from 'vitest'
import { allowedScript } from './trustedTypes'

const page = 'https://site.example/index.html'

it('lets scripts come from the site and the robot check only', () => {
  for (const address of ['/assets/worker.js', 'https://challenges.cloudflare.com/turnstile/v0/api.js']) {
    expect(allowedScript(address, page)).toBe(address)
  }
  for (const address of [
    'https://evil.example/x.js',
    '//evil.example/x.js',
    'https://challenges.cloudflare.com.evil.example/x.js',
    'data:text/javascript,alert(1)',
  ]) {
    expect(() => allowedScript(address, page)).toThrow('Refused')
  }
})
