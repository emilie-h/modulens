/**
 * Browser check with a real MuseScore file, against a running dev server.
 * Usage: node e2e/musescore.mjs <score.mscz> <screenshotDir>
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'

const [score, shots] = process.argv.slice(2)
const executablePath = process.env.BROWSER_PATH
const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
const problems = []
page.on('pageerror', (e) => problems.push(e.message))
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))

const drawn = () =>
  page.waitForFunction(() => {
    const img = document.querySelector('[data-testid="score-page"]')
    return img && img.dataset.busy === 'false' && img.complete && img.naturalWidth > 0
  }, null, { timeout: 60_000 })
const preview = () => page.locator('section')

await page.goto(process.env.APP_URL ?? 'http://localhost:5173/')
/** Three semitones up from G major is B flat major. */
async function raiseToBFlat() {
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Raise semitones' }).click()
}
let started = Date.now()
await page.getByLabel('Choose a score file').setInputFiles(score)
await drawn()
console.log(`opened in ${Date.now() - started} ms`)
await preview().screenshot({ path: join(shots, 'm1-original.png') })

const old = await page.getByTestId('score-page').getAttribute('src')
started = Date.now()
await raiseToBFlat()
await page.waitForFunction(
  (src) => document.querySelector('[data-testid="score-page"]')?.getAttribute('src') !== src,
  old,
)
await drawn()
console.log(`transposed and redrawn in ${Date.now() - started} ms`)
await preview().screenshot({ path: join(shots, 'm2-transposed.png') })
console.log('notices:', await page.locator('aside ul li').allTextContents())

for (const [button, extension] of [['Download MuseScore', '.mscz'], ['Download MusicXML', '.musicxml']]) {
  await page.getByLabel('Download as').selectOption(extension === '.mscz' ? 'musescore' : 'musicxml')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button }).click(),
  ])
  assert.ok(download.suggestedFilename().endsWith(`(B♭ major)${extension}`.replace('♭', 'b')))
  const data = readFileSync(await download.path())
  console.log(button, '->', download.suggestedFilename(), data.length, 'bytes')
  if (extension === '.mscz') {
    // The downloaded file must open again in the app.
    await page.getByRole('button', { name: 'Open another file' }).click()
    await page.getByLabel('Choose a score file').setInputFiles({
      name: 'again.mscz', mimeType: 'application/octet-stream', buffer: data,
    })
    await drawn()
    await page.getByText('2 flats (B♭ major)').waitFor()
    await page.getByRole('button', { name: 'Open another file' }).click()
    await page.getByLabel('Choose a score file').setInputFiles(score)
    await drawn()
    await raiseToBFlat()
    await drawn()
  }
}
assert.deepEqual(problems, [], 'browser errors')
console.log('MuseScore browser check passed')
await browser.close()
