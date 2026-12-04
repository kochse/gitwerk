import { tr } from '../../shared/i18n.ts'
export interface DiffLine {
  kind: 'ctx' | 'add' | 'del' | 'h' | 'meta'
  text: string
  a?: number
  b?: number
  /** Index of the raw line in the diff text */
  idx: number
  /** Hunk this line belongs to (-1 outside hunks) */
  hunk: number
}

const HUNK = /@@+ -(\d+)(?:,\d+)? (?:-\d+(?:,\d+)? )*\+(\d+)/

/** Turns unified diff output into display lines with old/new line numbers. */
export function parseDiff(diff: string): DiffLine[] {
  const out: DiffLine[] = []
  let a = 0
  let b = 0
  let inHunk = false
  let hunk = -1
  diff.split('\n').forEach((raw, idx) => {
    if (raw.startsWith('diff --git') || raw.startsWith('diff --cc')) {
      inHunk = false
      return
    }
    if (raw.startsWith('@@')) {
      const m = HUNK.exec(raw)
      a = m ? Number(m[1]) : a
      b = m ? Number(m[2]) : b
      out.push({ kind: 'h', text: raw, idx, hunk: ++hunk })
      inHunk = true
      return
    }
    if (!inHunk) {
      if (raw.startsWith('Binary files')) out.push({ kind: 'meta', text: tr('Binärdatei – keine Textansicht'), idx, hunk: -1 })
      else if (/^(similarity|rename from|rename to|new file|deleted file|old mode|new mode)/.test(raw)) out.push({ kind: 'meta', text: raw, idx, hunk: -1 })
      return
    }
    if (raw.startsWith('+')) out.push({ kind: 'add', text: raw, b: b++, idx, hunk })
    else if (raw.startsWith('-')) out.push({ kind: 'del', text: raw, a: a++, idx, hunk })
    else if (raw.startsWith('\\')) out.push({ kind: 'meta', text: raw.slice(2), idx, hunk })
    else out.push({ kind: 'ctx', text: raw, a: a++, b: b++, idx, hunk })
  })
  // drop trailing empty context produced by the final newline
  while (out.length && out[out.length - 1].kind === 'ctx' && out[out.length - 1].text === '') out.pop()
  return out
}

/**
 * Builds a patch that contains only the selected +/- lines (raw line indices).
 *
 * Forward patches (stage) leave unselected additions out and keep unselected
 * removals as context. Reverse patches (unstage, discard) are applied with
 * `git apply --reverse`, so it is the other way round: unselected additions
 * stay as context and unselected removals are left out.
 * Line counts in hunk headers are fixed by `git apply --recount`.
 */
export function buildPatch(diff: string, selected: Set<number>, reverse: boolean): string | null {
  const raw = diff.split('\n')
  const first = raw.findIndex((l) => l.startsWith('@@'))
  if (first === -1) return null
  const out: string[] = raw.slice(0, first)
  let any = false

  let i = first
  while (i < raw.length) {
    const start = i
    let end = i + 1
    while (end < raw.length && !raw[end].startsWith('@@') && !raw[end].startsWith('diff --git')) end++
    const body: string[] = []
    let hunkHasSel = false
    let keptPrev = true
    for (let j = start + 1; j < end; j++) {
      const l = raw[j]
      const c = l[0]
      if (c === '+' || c === '-') {
        const sel = selected.has(j)
        if (sel) {
          hunkHasSel = true
          body.push(l)
          keptPrev = true
        } else if ((c === '+') === reverse) {
          // becomes context
          body.push(' ' + l.slice(1))
          keptPrev = true
        } else {
          keptPrev = false
        }
      } else if (c === '\\') {
        if (keptPrev) body.push(l)
      } else if (c === ' ') {
        body.push(l)
        keptPrev = true
      }
    }
    if (hunkHasSel) {
      out.push(raw[start], ...body)
      any = true
    }
    i = end
    if (i < raw.length && raw[i].startsWith('diff --git')) break
  }
  return any ? out.join('\n') + '\n' : null
}

/** Raw indices of all +/- lines of one hunk. */
export function hunkLines(lines: DiffLine[], hunk: number): number[] {
  return lines.filter((l) => l.hunk === hunk && (l.kind === 'add' || l.kind === 'del')).map((l) => l.idx)
}

// ---- word highlighting and side-by-side layout ----------------------------------

export interface Span {
  text: string
  changed: boolean
}

const TOKEN = /\w+|\s+|[^\w\s]/g
const MAX_TOKENS = 300

function merge(spans: Span[]): Span[] {
  const out: Span[] = []
  for (const s of spans) {
    const last = out[out.length - 1]
    if (last && last.changed === s.changed) last.text += s.text
    else if (s.text) out.push({ ...s })
  }
  return out
}

/** Which words differ between an old and a new line (both without the +/- marker). */
export function wordDiff(a: string, b: string): [Span[], Span[]] {
  const x = a.match(TOKEN) ?? []
  const y = b.match(TOKEN) ?? []
  if (x.length > MAX_TOKENS || y.length > MAX_TOKENS) return [[{ text: a, changed: true }], [{ text: b, changed: true }]]
  // longest common subsequence of tokens
  const n = x.length
  const m = y.length
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const left: Span[] = []
  const right: Span[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      left.push({ text: x[i++], changed: false })
      right.push({ text: y[j++], changed: false })
    } else if (dp[i + 1][j] >= dp[i][j + 1]) left.push({ text: x[i++], changed: true })
    else right.push({ text: y[j++], changed: true })
  }
  while (i < n) left.push({ text: x[i++], changed: true })
  while (j < m) right.push({ text: y[j++], changed: true })
  // a line with almost nothing in common reads better without highlighting
  // whitespace in common does not count
  const words = (t: string[]) => t.filter((x) => /\S/.test(x)).length
  const common = words(left.filter((s) => !s.changed).map((s) => s.text))
  if (common === 0 || common < Math.min(words(x), words(y)) / 4) return [[{ text: a, changed: false }], [{ text: b, changed: false }]]
  return [merge(left), merge(right)]
}

/**
 * Pairs removed and added lines that replace each other (a run of "-" lines followed by a run of "+" lines),
 * by raw index in both directions.
 */
export function pairLines(lines: DiffLine[]): Map<number, number> {
  const pairs = new Map<number, number>()
  for (let i = 0; i < lines.length; ) {
    if (lines[i].kind !== 'del') {
      i++
      continue
    }
    const dels: DiffLine[] = []
    while (i < lines.length && lines[i].kind === 'del') dels.push(lines[i++])
    const adds: DiffLine[] = []
    while (i < lines.length && lines[i].kind === 'add') adds.push(lines[i++])
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
      pairs.set(dels[k].idx, adds[k].idx)
      pairs.set(adds[k].idx, dels[k].idx)
    }
  }
  return pairs
}

export type SideRow =
  | { kind: 'full'; line: DiffLine }
  | { kind: 'pair'; left: DiffLine | null; right: DiffLine | null }

/** Rows for the side-by-side view: old version left, new version right. */
export function sideBySide(lines: DiffLine[]): SideRow[] {
  const rows: SideRow[] = []
  for (let i = 0; i < lines.length; ) {
    const l = lines[i]
    if (l.kind === 'h' || l.kind === 'meta') {
      rows.push({ kind: 'full', line: l })
      i++
    } else if (l.kind === 'ctx') {
      rows.push({ kind: 'pair', left: l, right: l })
      i++
    } else {
      const dels: DiffLine[] = []
      while (i < lines.length && lines[i].kind === 'del') dels.push(lines[i++])
      const adds: DiffLine[] = []
      while (i < lines.length && lines[i].kind === 'add') adds.push(lines[i++])
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ kind: 'pair', left: dels[k] ?? null, right: adds[k] ?? null })
    }
  }
  return rows
}
