/** Which bar on the drawn pages is playing at each moment, for the highlight. */

/** A bar on a page, as fractions of the page's width and height. */
export interface Box {
  left: number
  right: number
  /** Top and bottom of the line of music the bar is on. */
  top: number
  bottom: number
}

export interface Step extends Box {
  /** Seconds from the start of the score, when the bar begins. */
  time: number
  page: number
}

/** The parts of the Verovio toolkit used here. The score must be loaded already. */
export interface Toolkit {
  renderToMIDI(): string
  renderToTimemap(options: object): { tstamp: number; measureOn?: string }[]
  renderToSVG(page: number): string
  getPageCount(): number
}

export function buildPlayback(verovio: Toolkit): { midi: string; steps: Step[]; end: number } {
  const midi = verovio.renderToMIDI()
  const bars = new Map<string, Box & { page: number }>()
  for (let page = 1; page <= verovio.getPageCount(); page++) {
    for (const [id, box] of barBoxes(verovio.renderToSVG(page))) bars.set(id, { ...box, page })
  }
  const steps: Step[] = []
  // Rests are asked for too, so that the last entry is where the score ends, not its last note.
  const timemap = verovio.renderToTimemap({ includeRests: true, includeMeasures: true })
  for (const { tstamp, measureOn } of timemap) {
    // A repeated bar has an id of its own, but is drawn only once.
    const bar = measureOn && bars.get(measureOn.replace(/-rend\d+$/, ''))
    if (bar) steps.push({ time: tstamp / 1000, ...bar })
  }
  return { midi, steps, end: (timemap.at(-1)?.tstamp ?? 0) / 1000 }
}

/** Finds every bar in a page that Verovio drew with `svgViewBox`. */
export function barBoxes(svg: string): Map<string, Box> {
  const boxes = new Map<string, Box>()
  const view = /class="definition-scale"[^>]*viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg)
  const margin = /class="page-margin" transform="translate\(([\d.-]+), ([\d.-]+)\)"/.exec(svg)
  if (!view || !margin) return boxes
  const [width, height] = [Number(view[1]), Number(view[2])]
  const [left, above] = [Number(margin[1]), Number(margin[2])]

  for (const system of svg.split(/(?=<g [^>]*class="system")/).slice(1)) {
    const bars: { id: string; from: number; to: number }[] = []
    const levels: number[] = []
    for (const bar of system.split(/(?=<g id="[^"]*" class="measure[ "])/).slice(1)) {
      const xs: number[] = []
      // Staff lines are the level paths directly inside a staff.
      for (const staff of bar.matchAll(/class="staff">((?:\s*<path d="M[^"]*"[^>]*\/>)+)/g)) {
        for (const line of staff[1]!.matchAll(/d="M([\d.-]+) ([\d.-]+) L([\d.-]+) \2"/g)) {
          xs.push(Number(line[1]), Number(line[3]))
          levels.push(Number(line[2]))
        }
      }
      const id = /^<g id="([^"]*)"/.exec(bar)![1]!
      if (xs.length) bars.push({ id, from: Math.min(...xs), to: Math.max(...xs) })
    }
    // A little room above and below the outer staff lines.
    const space = 180
    const top = Math.max(0, (Math.min(...levels) + above - space) / height)
    const bottom = Math.min(1, (Math.max(...levels) + above + space) / height)
    for (const { id, from, to } of bars) {
      boxes.set(id, { left: (from + left) / width, right: (to + left) / width, top, bottom })
    }
  }
  return boxes
}

/** The bar being played at a moment, or nothing before the first. */
export function stepAt(steps: Step[], time: number): Step | undefined {
  let low = 0
  let high = steps.length
  while (low < high) {
    const middle = (low + high) >> 1
    // A hair of tolerance: times arrive rounded from two different sources.
    if (steps[middle]!.time <= time + 0.005) low = middle + 1
    else high = middle
  }
  return steps[low - 1]
}

/** The first time the bar at a point of a page is played. */
export function barAt(steps: Step[], page: number, x: number, y: number): Step | undefined {
  return steps.find(
    (s) => s.page === page && x >= s.left && x <= s.right && y >= s.top && y <= s.bottom,
  )
}
