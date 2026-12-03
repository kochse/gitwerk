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
      if (raw.startsWith('Binary files')) out.push({ kind: 'meta', text: 'Binärdatei – keine Textansicht', idx, hunk: -1 })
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
