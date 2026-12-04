import { useEffect, useRef, useState, type RefObject } from 'react'
import { parseMidi } from '../../core/playback/midi'
import { Player } from '../../core/playback/player'
import { barAt, stepAt, type Step } from '../../core/playback/timeline'
import type { PlaybackRequest, PlaybackResponse } from '../workspace/renderer.worker'

/**
 * Playback of the score the preview worker is showing. The notes are asked for on the
 * first press of Play, and again whenever the score changes, for example after transposing.
 */
interface Point {
  page: number
  /** Fractions of the page's width and height. */
  x: number
  y: number
}

export function usePlayback(worker: RefObject<Worker | null>, xml: string) {
  const player = useRef<Player | null>(null)
  const steps = useRef<Step[]>([])
  const latest = useRef(0)
  /** The score the loaded notes belong to. */
  const loaded = useRef('')
  const startWhenLoaded = useRef(false)
  const startPage = useRef(1)
  /** A bar clicked before the notes were ready. */
  const clicked = useRef<Point>(null)
  const [loop, setLoop] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [, setFrame] = useState(0)
  const redraw = () => setFrame((n) => n + 1)

  function instance() {
    if (!player.current) {
      player.current = new Player(redraw)
      player.current.loop = loop
    }
    return player.current
  }

  useEffect(
    () => () => {
      player.current?.dispose()
      player.current = null
      loaded.current = ''
    },
    [],
  )

  /** Moves to a bar, without starting or stopping the sound. */
  function moveTo({ page, x, y }: Point) {
    const bar = barAt(steps.current, page, x, y)
    // Just inside the bar, so that the first one shows its highlight too.
    if (bar) instance().seek(bar.time + 0.001)
  }

  function request() {
    latest.current += 1
    setLoading(true)
    setError('')
    worker.current?.postMessage({ id: latest.current, xml, playback: true } satisfies PlaybackRequest)
  }

  useEffect(() => {
    if (loaded.current && loaded.current !== xml) request()
  }, [xml])

  /** Hand every message of the worker that is about playback to this. */
  function receive(data: PlaybackResponse) {
    if (data.id !== latest.current) return
    setLoading(false)
    try {
      if ('failed' in data) throw new Error('no playback')
      const song = parseMidi(Uint8Array.from(atob(data.midi), (c) => c.charCodeAt(0)))
      const music = instance()
      steps.current = data.steps
      loaded.current = data.xml
      // Bars of rest at the end are part of the music too.
      music.load({ ...song, duration: Math.max(song.duration, data.end) })
      if (startWhenLoaded.current) {
        // Pressing Play on a later page starts there.
        const first = data.steps.find((s) => s.page === startPage.current)
        if (startPage.current > 1 && first) music.seek(first.time)
        music.play()
      }
      if (clicked.current) moveTo(clicked.current)
    } catch {
      player.current?.stop()
      loaded.current = ''
      setError('This score could not be played.')
    }
    startWhenLoaded.current = false
    clicked.current = null
  }

  const playing = player.current?.playing ?? false
  const position = player.current?.position ?? 0

  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function tick() {
      redraw()
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing])

  function toggle(page: number) {
    const music = instance()
    music.unlock() // must happen during the click
    if (music.playing) {
      music.pause()
    } else if (loaded.current === xml) {
      const first = steps.current.find((s) => s.page === page)
      if (music.position === 0 && page > 1 && first) music.seek(first.time)
      music.play()
    } else {
      startWhenLoaded.current = true
      startPage.current = page
      request()
    }
  }

  return {
    playing,
    loading,
    error,
    position,
    duration: player.current?.duration ?? 0,
    /** Where the cursor belongs, once playing has started. */
    cursor: playing || position > 0 ? stepAt(steps.current, position) : undefined,
    loop,
    toggle,
    receive,
    /** Back to the beginning. Carries on playing if it was. */
    restart: () => {
      if (player.current?.playing) player.current.seek(0)
      else player.current?.stop()
    },
    toggleLoop: () => {
      instance().loop = !loop
      setLoop(!loop)
    },
    /** A click on the score. */
    jump: (point: Point) => {
      instance().unlock()
      if (loaded.current === xml) {
        moveTo(point)
      } else if (!loading) {
        clicked.current = point
        request()
      }
    },
    seek: (time: number) => player.current?.seek(time),
  }
}
