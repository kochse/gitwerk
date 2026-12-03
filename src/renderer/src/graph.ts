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
}

export interface GraphRow {
  lane: number
  color: number
  merge: boolean
  segments: Segment[]
}

/**
 * Assigns each commit a lane and the line segments that connect it with its
 * children (above) and parents (below). Commits must be ordered children first.
 */
export function layoutGraph(commits: Commit[]): { rows: GraphRow[]; width: number } {
  const lanes: (string | null)[] = [] // hash each lane is waiting for
  const colors: number[] = []
  let nextColor = 0
  let width = 1
  const rows: GraphRow[] = []

  const open = (hash: string): number => {
    let i = lanes.indexOf(null)
    if (i === -1) i = lanes.length
    lanes[i] = hash
    colors[i] = nextColor++ % LANE_COLORS.length
    return i
  }

  for (const c of commits) {
    const before = lanes.slice()
    const segments: Segment[] = []

    let lane = lanes.indexOf(c.hash)
    if (lane === -1) lane = open(c.hash)
    const color = colors[lane]

    // Upper half: everything arriving from the previous row.
    before.forEach((h, i) => {
      if (h === null) return
      if (h === c.hash) segments.push({ x1: i, y1: 0, x2: lane, y2: 1, color: colors[i] })
      else segments.push({ x1: i, y1: 0, x2: i, y2: 1, color: colors[i] })
    })
    lanes.forEach((h, i) => {
      if (h === c.hash) lanes[i] = null
    })

    // Lower half: the first parent continues this lane, others branch out.
    const [first, ...rest] = c.parents
    const fromNode = new Set<number>()
    if (first !== undefined) {
      const existing = lanes.indexOf(first)
      if (existing === -1) {
        lanes[lane] = first
        colors[lane] = color
        fromNode.add(lane)
      } else {
        fromNode.add(existing) // joins a lane that already waits for this parent
      }
    }
    for (const p of rest) {
      const existing = lanes.indexOf(p)
      fromNode.add(existing === -1 ? open(p) : existing)
    }

    lanes.forEach((h, i) => {
      if (h === null) return
      const passesThrough = before[i] !== null && before[i] !== c.hash && before[i] === h
      if (passesThrough) segments.push({ x1: i, y1: 1, x2: i, y2: 2, color: colors[i] })
    })
    for (const t of fromNode) segments.push({ x1: lane, y1: 1, x2: t, y2: 2, color: colors[t] })

    while (lanes.length && lanes[lanes.length - 1] === null) {
      lanes.pop()
      colors.pop()
    }
    width = Math.max(width, lanes.length, lane + 1, ...segments.map((s) => Math.max(s.x1, s.x2) + 1))
    rows.push({ lane, color, merge: c.parents.length > 1, segments })
  }
  return { rows, width }
}
