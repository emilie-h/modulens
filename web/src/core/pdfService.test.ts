import { describe, expect, it } from 'vitest'
import { keepToken, takeToken } from './botCheck'
import { convertPdf, progressFraction, progressLabel, type PdfProgress } from './pdfService'

/** Answers requests in order with the given responses; an Error stands for a network failure. */
function replies(...queue: (Response | Error)[]) {
  const urls: string[] = []
  const send = (async (url: string) => {
    urls.push(url)
    const next = queue.shift()!
    if (next instanceof Error) throw next
    return next
  }) as unknown as typeof fetch
  return { send, urls }
}

const json = (body: unknown, status = 200) => Response.json(body, { status })

function convert(send: typeof fetch, signal = new AbortController().signal) {
  const seen: PdfProgress[] = []
  const result = convertPdf(new Blob(['%PDF-1.7']), {
    signal,
    onProgress: (p) => seen.push(p),
    base: '/api',
    pollMilliseconds: 0,
    fetch: send,
  })
  return { result, seen }
}

describe('convertPdf', () => {
  it('can upload to storage with the form the service gives', async () => {
    const sent: [string, RequestInit][] = []
    const queue = [
      json({ id: 'a', upload: { url: 'https://store.example/', fields: { key: 'k', policy: 'p' } } }, 202),
      new Response(null, { status: 204 }),
      json({ status: 'done' }),
      new Response('<score-partwise/>'),
    ]
    const send = (async (url: string, init: RequestInit) => {
      sent.push([url, init])
      return queue.shift()!
    }) as unknown as typeof fetch
    await convertPdf(new Blob(['%PDF-1.7']), {
      signal: new AbortController().signal,
      onProgress: () => {},
      base: '/api',
      toStorage: true,
      pollMilliseconds: 0,
      fetch: send,
    })
    expect(sent.map(([url]) => url)).toEqual([
      '/api/jobs', 'https://store.example/', '/api/jobs/a', '/api/jobs/a/result',
    ])
    expect(sent[0]![1].body).toBe('{"size":8}')
    expect([...(sent[1]![1].body as FormData).keys()]).toEqual(['key', 'policy', 'file'])
  })

  it('sends the token of the robot check with the request', async () => {
    const sent: unknown[] = []
    const send = (async (_url: string, init: RequestInit) => {
      sent.push(init.body)
      return json({ error: 'The robot check failed. Try again.' }, 403)
    }) as unknown as typeof fetch
    const result = convertPdf(new Blob(['%PDF-1.7']), {
      signal: new AbortController().signal,
      onProgress: () => {},
      base: '/api',
      toStorage: true,
      token: 'passed',
      fetch: send,
    })
    await expect(result).rejects.toThrow('robot check failed')
    expect(sent).toEqual(['{"size":8,"token":"passed"}'])
  })

  it('uploads, follows the progress and returns the score', async () => {
    const { send, urls } = replies(
      json({ id: 'abc' }, 202),
      json({ status: 'queued' }),
      new Error('one missed check'),
      json({ status: 'running', page: 1, pages: 2 }),
      json({ status: 'done', warnings: ['bar 3'] }),
      new Response('<score-partwise/>'),
    )
    const { result, seen } = convert(send)
    const { musicXml, warnings } = await result
    expect(new TextDecoder().decode(musicXml)).toBe('<score-partwise/>')
    expect(warnings).toEqual(['bar 3'])
    expect(seen.at(-1)).toEqual({ stage: 'reading', done: 1, total: 2 })
    expect(urls.at(-1)).toBe('/api/jobs/abc/result')
  })

  it('passes on the message of the service', async () => {
    const rejected = convert(replies(json({ error: 'The file is not a PDF.' }, 400)).send)
    await expect(rejected.result).rejects.toThrow('not a PDF')
    const failed = convert(
      replies(json({ id: 'a' }), json({ status: 'error', error: 'No pages.' })).send,
    )
    await expect(failed.result).rejects.toThrow('No pages.')
  })

  it('says when the service cannot be reached or has forgotten the job', async () => {
    const down = convert(replies(new Response('', { status: 502 })).send)
    await expect(down.result).rejects.toThrow('Could not reach')
    const lost = convert(replies(json({ id: 'a' }), json({ error: 'Not found.' }, 404)).send)
    await expect(lost.result).rejects.toThrow('conversion was lost')
  })

  it('stops when cancelled', async () => {
    const controller = new AbortController()
    const { send } = replies(json({ id: 'a' }))
    const { result } = convert(send, controller.signal)
    controller.abort()
    await expect(result).rejects.toThrow(/abort/i)
  })
})

describe('progress', () => {
  it('only ever moves forward', () => {
    const steps: PdfProgress[] = [
      { stage: 'uploading' },
      { stage: 'queued' },
      { stage: 'reading', done: 0, total: 0 },
      { stage: 'reading', done: 0, total: 3 },
      { stage: 'reading', done: 1, total: 3 },
      { stage: 'reading', done: 2, total: 3 },
      { stage: 'reading', done: 3, total: 3 },
    ]
    const values = steps.flatMap((s) => [progressFraction(s, 0), progressFraction(s, 10_000)])
    expect(values).toEqual([...values].sort((a, b) => a - b))
    expect(values.at(-1)).toBeLessThan(1)
  })

  it('names the current step', () => {
    expect(progressLabel({ stage: 'reading', done: 1, total: 3 })).toContain('page 2 of 3')
    expect(progressLabel({ stage: 'reading', done: 3, total: 3 })).toContain('lyrics')
  })
})

describe('the token of the robot check', () => {
  it('is used once, and not when it is too old', () => {
    keepToken('a', 0)
    expect(takeToken(1000)).toBe('a')
    expect(takeToken(1000)).toBeUndefined()
    keepToken('b', 0)
    expect(takeToken(5 * 60 * 1000)).toBeUndefined()
  })
})
