import type { Commit } from '../../shared/types'

/** Lane colors come from the theme (--lane0 … --lane7 in styles.css). */
export const LANE_COLORS = Array.from({ length: 8 }, (_, i) => `var(--lane${i})`)

/** A line inside one row. y: 0 = top edge, 1 = node height, 2 = bottom edge. */
export interface Segment {
  x1: number
  y1: 0 | 1
  x2: number
  y2: 1 | 2
  color: number
  /** part of the checked-out branch's line (first parents from HEAD) */
  head?: boolean
}

export interface GraphRow {
  lane: number
  color: number
  merge: boolean
  /** the commit is on the checked-out branch's first-parent line */
  head: boolean
  segments: Segment[]
}

/** Hashes on the first-parent line from HEAD (the commit whose refs contain HEAD). */
export function headChain(commits: Commit[]): Set<string> {
  const byHash = new Map(commits.map((c) => [c.hash, c]))
  const out = new Set<string>()
  let c = commits.find((x) => x.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> ')))
  while (c && !out.has(c.hash)) {
    out.add(c.hash)
    c = c.parents[0] ? byHash.get(c.parents[0]) : undefined
  }
  return out
}

/**
 * Assigns each commit a lane and the line segments that connect it with its
 * children (above) and parents (below). Commits must be ordered children first.
 */
export function layoutGraph(commits: Commit[], chain: Set<string> = new Set()): { rows: GraphRow[]; width: number } {
  const lanes: (string | null)[] = [] // hash each lane is waiting for
  const colors: number[] = []
  /** the lane carries the checked-out branch's line (it was continued by a commit on the chain) */
  const onHead: boolean[] = []
  let nextColor = 0
  let width = 1
  const rows: GraphRow[] = []

  const open = (hash: string): number => {
    let i = lanes.indexOf(null)
    if (i === -1) i = lanes.length
    lanes[i] = hash
    colors[i] = nextColor++ % LANE_COLORS.length
    onHead[i] = false
    return i
  }

  for (const c of commits) {
    const before = lanes.slice()
    const headBefore = onHead.slice()
    const colorsBefore = colors.slice()
    const segments: Segment[] = []

    let lane = lanes.indexOf(c.hash)
    if (lane === -1) lane = open(c.hash)
    const color = colors[lane]

    // Upper half: everything arriving from the previous row.
    before.forEach((h, i) => {
      if (h === null) return
      const head = !!headBefore[i]
      if (h === c.hash) segments.push({ x1: i, y1: 0, x2: lane, y2: 1, color: colors[i], head })
      else segments.push({ x1: i, y1: 0, x2: i, y2: 1, color: colors[i], head })
    })
    lanes.forEach((h, i) => {
      if (h === c.hash) {
        lanes[i] = null
        onHead[i] = false
      }
    })

    // Lower half: the first parent continues this lane, others branch out.
    const [first, ...rest] = c.parents
    const onChain = chain.has(c.hash)
    const fromNode = new Set<number>()
    if (first !== undefined) {
      const existing = lanes.indexOf(first)
      if (existing === -1) {
        lanes[lane] = first
        colors[lane] = color
        onHead[lane] = onChain
        fromNode.add(lane)
      } else {
        fromNode.add(existing) // joins a lane that already waits for this parent
        if (onChain) {
          // from here on that lane carries the HEAD line, in the HEAD line's color
          onHead[existing] = true
          colors[existing] = color
        }
      }
    }
    for (const p of rest) {
      const existing = lanes.indexOf(p)
      fromNode.add(existing === -1 ? open(p) : existing)
    }

    lanes.forEach((h, i) => {
      if (h === null) return
      const passesThrough = before[i] !== null && before[i] !== c.hash && before[i] === h
      if (passesThrough) segments.push({ x1: i, y1: 1, x2: i, y2: 2, color: colorsBefore[i] ?? colors[i], head: !!headBefore[i] })
    })
    for (const t of fromNode) segments.push({ x1: lane, y1: 1, x2: t, y2: 2, color: colors[t], head: onChain && lanes[t] === first })

    while (lanes.length && lanes[lanes.length - 1] === null) {
      lanes.pop()
      colors.pop()
      onHead.pop()
    }
    width = Math.max(width, lanes.length, lane + 1, ...segments.map((s) => Math.max(s.x1, s.x2) + 1))
    rows.push({ lane, color, merge: c.parents.length > 1, head: chain.has(c.hash), segments })
  }
  return { rows, width }
}
