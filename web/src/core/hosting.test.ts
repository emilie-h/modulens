import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

it('hosts the site with the same Content Security Policy as the app', () => {
  const directives = [...read('../../vite.config.ts').matchAll(/^ {2}"(.+)",/gm)].map((m) => m[1])
  expect(directives).toContain("connect-src 'none'")
  const policy = [...directives, "frame-ancestors 'none'"].join('; ')
  const hosting = read('../../../infra/hosting.yml')
  // The stack fills in what the page may connect to: nothing, unless it names a PDF service.
  const template = policy.replace("connect-src 'none'", 'connect-src ${ConnectSources}')
  expect(hosting).toContain(`ContentSecurityPolicy: !Sub "${template}"`)
  expect(hosting).toContain(`Default: "'none'"`)
})
