import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

it('hosts the site with the same Content Security Policy as the app', () => {
  const directives = [...read('../../vite.config.ts').matchAll(/^ {2}"(.+)",/gm)].map((m) => m[1])
  expect(directives).toContain("connect-src 'none'")
  const policy = [...directives, "frame-ancestors 'none'"].join('; ')
  const hosting = read('../../../infra/hosting.yml')
  // The stack fills in what the page may connect to: nothing, unless it names a PDF service.
  // And where the robot check comes from, if there is one.
  const template = policy
    .replace("connect-src 'none'", 'connect-src ${ConnectSources}')
    .replace(/script-src [^;]+/, '$& ${BotCheckOrigin}')
    .replace("frame-src 'none'", 'frame-src ${FrameSources}')
  expect(hosting).toContain(`- "${template}"`)
  expect(hosting).toContain(`Default: "'none'"`)
})

it('hosts the site with the other security headers the preview sends', () => {
  const hosting = read('../../../infra/hosting.yml')
  const config = read('../../vite.config.ts')
  for (const header of ['Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'Permissions-Policy']) {
    const value = new RegExp(`'${header}':\\s*'([^']+)'`).exec(config)?.[1]
    expect(hosting).toContain(`- Header: ${header}\n              Value: ${value}\n`)
  }
  expect(hosting).toContain('FrameOption: DENY')
})
