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
      else if (/^(similarity|rename from|rename to|new file|deleted file|old mode|new mode)/.test(raw))
        out.push({ kind: 'meta', text: raw, idx, hunk: -1 })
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
  for (let i = 0; i < lines.length;) {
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

export type SideRow = { kind: 'full'; line: DiffLine } | { kind: 'pair'; left: DiffLine | null; right: DiffLine | null }

/** Rows for the side-by-side view: old version left, new version right. */
export function sideBySide(lines: DiffLine[]): SideRow[] {
  const rows: SideRow[] = []
  for (let i = 0; i < lines.length;) {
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
      for (let k = 0; k < Math.max(dels.length, adds.length); k++)
        rows.push({ kind: 'pair', left: dels[k] ?? null, right: adds[k] ?? null })
    }
  }
  return rows
}

// ---- move detection & symbol outline -------------------------------------------

/**
 * Detects runs of >= 2 non-trivial deleted lines that reappear verbatim (ignoring
 * leading/trailing whitespace) as added lines elsewhere in the diff.
 * Returns the set of raw line indices (`DiffLine.idx`) that are moved code.
 */
export function detectMovedLines(lines: DiffLine[]): Set<number> {
  const moved = new Set<number>()
  const norm = (l: DiffLine) => l.text.slice(1).trim()
  const meaningful = (s: string) => s.length >= 3 && !/^[{}[\]();,]+$/.test(s)

  // Collect contiguous runs of del and add lines
  const delRuns: DiffLine[][] = []
  const addRuns: DiffLine[][] = []
  for (let i = 0; i < lines.length;) {
    const k = lines[i].kind
    if (k === 'del' || k === 'add') {
      const run: DiffLine[] = []
      while (i < lines.length && lines[i].kind === k) run.push(lines[i++])
      if (k === 'del') delRuns.push(run)
      else addRuns.push(run)
    } else {
      i++
    }
  }

  // Index 2-line normalized shingles from all add runs
  const addKeys = new Map<string, { run: DiffLine[]; pos: number }[]>()
  for (const run of addRuns) {
    for (let i = 0; i + 1 < run.length; i++) {
      const a = norm(run[i])
      const b = norm(run[i + 1])
      if (!meaningful(a) && !meaningful(b)) continue
      const key = `${a}\0${b}`
      const arr = addKeys.get(key) ?? []
      arr.push({ run, pos: i })
      addKeys.set(key, arr)
    }
  }

  for (const dRun of delRuns) {
    for (let i = 0; i + 1 < dRun.length; i++) {
      const key = `${norm(dRun[i])}\0${norm(dRun[i + 1])}`
      const matches = addKeys.get(key)
      if (!matches) continue
      for (const m of matches) {
        // Ignore if this del run is immediately adjacent to this add run (in-place edit)
        const dEnd = dRun[dRun.length - 1].idx
        const aStart = m.run[0].idx
        if (Math.abs(aStart - dEnd) <= 2) continue
        // Extend the match as far as lines continue matching
        let len = 2
        while (i + len < dRun.length && m.pos + len < m.run.length && norm(dRun[i + len]) === norm(m.run[m.pos + len])) {
          len++
        }
        for (let k = 0; k < len; k++) {
          moved.add(dRun[i + k].idx)
          moved.add(m.run[m.pos + k].idx)
        }
        i += len - 1
        break
      }
    }
  }
  return moved
}

export interface DiffSymbol {
  name: string
  idx: number
  line?: number
}

const DECL_RE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum|struct|trait|impl|def|fn|func)\s+([A-Za-z_$][\w$]*)|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/

/** Extracts jumpable function/class/type symbols from hunk headers and changed lines. */
export function extractDiffSymbols(lines: DiffLine[]): DiffSymbol[] {
  const out: DiffSymbol[] = []
  const seen = new Set<string>()
  const add = (name: string, idx: number, line?: number) => {
    const clean = name.trim()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    out.push({ name: clean, idx, line })
  }

  for (const l of lines) {
    if (l.kind === 'h') {
      const after = l.text.replace(/^@@[^@]*@@\s*/, '').trim()
      if (after) {
        const m = DECL_RE.exec(after)
        const name = m?.[1] || m?.[2] || after.slice(0, 40)
        add(name, l.idx, l.b)
      }
    } else if (l.kind === 'add' || l.kind === 'del') {
      const m = DECL_RE.exec(l.text.slice(1))
      if (m) add(m[1] || m[2], l.idx, l.b ?? l.a)
    }
  }
  return out
}

/**
 * Word-level highlighting for the two sides of a conflict block: lines equal on both
 * sides stay plain; lines that differ between two equal lines are paired in order and
 * their changed words are marked. Unpaired lines are left plain (the whole line differs).
 */
export function blockWordSpans(a: string[], b: string[]): [Span[][], Span[][]] {
  const plain = (l: string): Span[] => [{ text: l, changed: false }]
  const left = a.map(plain)
  const right = b.map(plain)
  if (a.length * b.length > 250_000) return [left, right]
  const n = a.length
  const m = b.length
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  let i = 0
  let j = 0
  const pairGap = (i0: number, i1: number, j0: number, j1: number) => {
    for (let k = 0; i0 + k < i1 && j0 + k < j1; k++) {
      const x = a[i0 + k]
      const y = b[j0 + k]
      if (x.length > 1000 || y.length > 1000) continue
      const [l, r] = wordDiff(x, y)
      left[i0 + k] = l
      right[j0 + k] = r
    }
  }
  let gi = 0
  let gj = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairGap(gi, i, gj, j)
      i++
      j++
      gi = i
      gj = j
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  pairGap(gi, n, gj, m)
  return [left, right]
}
