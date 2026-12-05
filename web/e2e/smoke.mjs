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

// A build with a robot check loads Cloudflare's widget on the start page: stand in for it.
await page.route('https://challenges.cloudflare.com/**', (route) =>
  route.fulfill({
    contentType: 'text/javascript',
    body: 'window.turnstile = { render: () => "widget", remove() {} }',
  }),
)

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

// The main page goes on with questions, and ends with the policies.
await page.getByText('What can I open?').click()
await page.locator('#faq').getByText(/MuseScore and MusicXML scores/).waitFor()
for (const [link, text] of [
  ['Privacy Policy', /no cookies/],
  ['Terms of Use', /GNU AGPL/],
]) {
  await page.getByRole('link', { name: link }).click()
  await page.getByRole('heading', { level: 1, name: link }).waitFor()
  await page.getByText(text).waitFor()
  await shot(`1b-${link.split(' ')[0].toLowerCase()}`)
}
await page.goBack()
await page.getByRole('heading', { level: 1, name: 'Privacy Policy' }).waitFor()
const mail = page.locator('main a[href^="mailto:"]')
assert.equal(await mail.count(), 0, 'the address is on the page before it is asked for')
await page.getByRole('button', { name: 'show email address' }).click()
assert.match(await mail.getAttribute('href'), /^mailto:.+@.+/)
await page.getByRole('button', { name: 'Back to start', exact: true }).click()
await page.getByRole('heading', { name: /Play every score/ }).waitFor()

// Sample score: open, transpose, compare.
await page.getByRole('button', { name: 'Try the sample' }).click()
await drawn()
const before = await imageSource()
const press = async (name, times) => {
  for (let i = 0; i < times; i++) await page.getByRole('button', { name: `${name} semitones` }).click()
}
let started = Date.now()
await press('Raise', 3)
await page.waitForFunction(
  (old) => document.querySelector('[data-testid="score-page"]')?.getAttribute('src') !== old,
  before,
)
await drawn()
console.log(`key change redrawn in ${Date.now() - started} ms`)
assert.equal(await page.getByTestId('semitones').textContent(), '+3')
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

// Playback: the time runs, the cursor moves, and both carry on through a change of key.
const cursor = page.getByTestId('play-cursor')
const cursorStyle = () => cursor.getAttribute('style')
const seconds = async () => {
  const [, m, s] = /(\d+):(\d\d) \//.exec(await page.getByTestId('play-time').textContent())
  return Number(m) * 60 + Number(s)
}
await page.getByRole('button', { name: 'Play', exact: true }).click()
await cursor.waitFor({ timeout: 60_000 })
const firstPlace = await cursorStyle()
await page.waitForTimeout(2500)
assert.ok((await seconds()) >= 2, 'the time runs')
assert.notEqual(await cursorStyle(), firstPlace, 'the highlight moves on to the next bar')
await shot('2b-playing')
await press('Lower', 1) // D major
await page.waitForTimeout(1500)
await drawn()
assert.ok((await seconds()) >= 3, 'playing carries on after transposing')
await page.getByRole('button', { name: 'Pause' }).click()
const paused = await cursorStyle()
await page.waitForTimeout(500)
assert.equal(await cursorStyle(), paused, 'pause holds the cursor')
const lit = await cursor.boundingBox() // the second or third bar
await page.getByRole('button', { name: 'Back to the beginning' }).click()
await cursor.waitFor({ state: 'detached' })
assert.equal(await seconds(), 0)
// A click on the score jumps to that bar without starting the sound.
await page.mouse.click(lit.x + lit.width / 2, lit.y + lit.height / 2)
await cursor.waitFor({ timeout: 10_000 })
const again = await cursor.boundingBox()
assert.ok(Math.abs(again.x - lit.x) < 2 && Math.abs(again.y - lit.y) < 2, 'the clicked bar lights up')
assert.ok((await seconds()) > 0)
await shot('2c-jumped')
await page.getByRole('button', { name: 'Play', exact: true }).waitFor()
await page.getByRole('button', { name: 'Loop' }).click()
assert.equal(await page.getByRole('button', { name: 'Loop' }).getAttribute('aria-pressed'), 'true')
await page.getByRole('button', { name: 'Back to the beginning' }).click()
await press('Raise', 1) // back to E flat
await drawn()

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
const offersPdf = (await zone.innerText()).includes('.pdf')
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
// A build that offers PDF input would send it to the real service, which a test must not use.
if (!offersPdf) {
  await dropFile('scan.pdf', '%PDF-1.7')
  await page.getByRole('alert').filter({ hasText: /PDF support is not ready/ }).waitFor()
}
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
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Raise semitones' }).click()
  }
  await page.waitForFunction(
    (src) => document.querySelector('[data-testid="score-page"]')?.getAttribute('src') !== src,
    old,
  )
  await drawn()
  console.log(`large score transposed and redrawn in ${Date.now() - started} ms`)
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
