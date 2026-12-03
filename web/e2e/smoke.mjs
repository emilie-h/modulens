/**
 * Browser smoke test against a running dev server.
 * Usage: node e2e/smoke.mjs <screenshotDir> [extraScore.musicxml]
 * Set BROWSER_PATH to any Chromium-based browser; otherwise Chrome is used.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const [shots, extraScore] = process.argv.slice(2)
const url = process.env.APP_URL ?? 'http://localhost:5173/'

const executablePath = process.env.BROWSER_PATH
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const problems = []
const external = new Set()
page.on('pageerror', (e) => problems.push(e.message))
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
page.on('request', (r) => {
  const { protocol, hostname } = new URL(r.url())
  if (protocol.startsWith('http') && hostname !== 'localhost') external.add(hostname)
})

const drawn = () =>
  page.waitForFunction(() => {
    const img = document.querySelector('[data-testid="score-page"]')
    return img && img.dataset.busy === 'false' && img.complete && img.naturalWidth > 0
  }, null, { timeout: 60_000 })
const imageSource = () => page.getByTestId('score-page').getAttribute('src')
const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })

await page.goto(url)
await page.getByRole('heading', { name: /Play every score/ }).waitFor()
await shot('1-home')

// Sample score: open, transpose, compare.
await page.getByRole('button', { name: 'Try the sample' }).click()
await drawn()
const before = await imageSource()
let started = Date.now()
await page.getByLabel('New key').selectOption('-3')
await page.waitForFunction(
  (old) => document.querySelector('[data-testid="score-page"]')?.getAttribute('src') !== old,
  before,
)
await drawn()
console.log(`key change redrawn in ${Date.now() - started} ms`)
assert.equal(await page.getByTestId('new-key').textContent(), 'E♭ major')
await shot('2-transposed')

// Download holds the transposed score.
const [download] = await Promise.all([
  page.waitForEvent('download'),
  page.getByRole('button', { name: 'Download MusicXML' }).click(),
])
const saved = readFileSync(await download.path(), 'utf8')
assert.match(saved, /<fifths>-3<\/fifths>/)
assert.match(saved, /<root-step>E<\/root-step><root-alter>-1<\/root-alter>/)
assert.equal(download.suggestedFilename(), 'Morning Light (Eb major).musicxml')

// The other formats are made in the browser, so the policy of the build applies to them too.
for (const [format, name, start] of [
  ['pdf', 'PDF', '%PDF-'],
  ['midi', 'MIDI', 'MThd'],
  ['mxl', 'MXL', 'PK'],
]) {
  await page.getByLabel('Download as').selectOption(format)
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.getByRole('button', { name: `Download ${name}` }).click(),
  ])
  const bytes = readFileSync(await file.path())
  assert.equal(bytes.subarray(0, start.length).toString('latin1'), start)
  if (format === 'pdf') await file.saveAs(join(shots, 'export.pdf'))
}

await page.getByRole('button', { name: 'Original' }).click()
await drawn()
await shot('3-original')

// Drag and drop onto the page, including an unsupported type.
async function dropFile(name, text) {
  const transfer = await page.evaluateHandle(
    ([fileName, content]) => {
      const data = new DataTransfer()
      data.items.add(new File([content], fileName))
      return data
    },
    [name, text],
  )
  for (const type of ['dragenter', 'dragover', 'drop']) {
    await page.dispatchEvent('body', type, { dataTransfer: transfer })
  }
}

// The header leads back to the start page, where the drop zone lights up under a file.
await page.getByRole('button', { name: 'Back to start', exact: true }).click()
const zone = page.getByTestId('drop-zone')
await zone.waitFor()
const hovering = await page.evaluateHandle(() => {
  const data = new DataTransfer()
  data.items.add(new File(['x'], 'a.musicxml'))
  return data
})
await page.dispatchEvent('body', 'dragenter', { dataTransfer: hovering })
await page.getByText('Drop to open this score').waitFor()
assert.equal(await zone.getAttribute('data-dragging'), 'true')
await shot('3b-dragging')
await page.dispatchEvent('body', 'dragleave', { dataTransfer: hovering })
await dropFile('scan.pdf', '%PDF-1.7')
await page.getByRole('alert').filter({ hasText: /PDF support is not ready|PDF service|PDF could not/ }).waitFor()
await dropFile('broken.musicxml', '<score-partwise><part>')
await page.getByRole('alert').filter({ hasText: /not valid XML|could not be read/ }).waitFor()

await dropFile('dropped.musicxml', saved)
await drawn()
assert.equal(await page.getByRole('alert').count(), 0)

if (extraScore) {
  await page.getByRole('button', { name: 'Open another file' }).click()
  started = Date.now()
  await page.getByLabel('Choose a score file').setInputFiles(extraScore)
  await drawn()
  console.log(`large score opened in ${Date.now() - started} ms`)
  const old = await imageSource()
  started = Date.now()
  await page.getByRole('button', { name: 'Raise semitones' }).waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'Semitones' }).click()
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Raise semitones' }).click()
  }
  await page.waitForFunction(
    (src) => document.querySelector('[data-testid="score-page"]')?.getAttribute('src') !== src,
    old,
  )
  await drawn()
  console.log(`large score transposed and redrawn in ${Date.now() - started} ms (incl. 4 clicks)`)
  await shot('4-large')
}

// Phone width must not scroll sideways.
await page.setViewportSize({ width: 390, height: 844 })
const overflow = await page.evaluate(
  () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
)
assert.ok(overflow <= 0, `workspace overflows by ${overflow}px on a phone`)
await shot('5-phone-workspace')
await page.goto(url)
await page.getByRole('heading', { name: /Play every score/ }).waitFor()
await shot('6-phone-home')

console.log('external hosts contacted:', [...external].join(', ') || 'none')
assert.deepEqual(problems, [], 'browser errors')
console.log('smoke test passed')
await browser.close()
