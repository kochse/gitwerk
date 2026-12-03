export interface DiffLine {
  kind: 'ctx' | 'add' | 'del' | 'h' | 'meta'
  text: string
  a?: number
  b?: number
}

const HUNK = /@@+ -(\d+)(?:,\d+)? (?:-\d+(?:,\d+)? )*\+(\d+)/

/** Turns unified diff output into display lines with old/new line numbers. */
export function parseDiff(diff: string): DiffLine[] {
  const out: DiffLine[] = []
  let a = 0
  let b = 0
  let inHunk = false
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git') || raw.startsWith('diff --cc')) {
      inHunk = false
      continue
    }
    if (raw.startsWith('@@')) {
      const m = HUNK.exec(raw)
      a = m ? Number(m[1]) : a
      b = m ? Number(m[2]) : b
      out.push({ kind: 'h', text: raw })
      inHunk = true
      continue
    }
    if (!inHunk) {
      if (raw.startsWith('Binary files')) out.push({ kind: 'meta', text: 'Binärdatei – keine Textansicht' })
      else if (/^(similarity|rename from|rename to|new file|deleted file|old mode|new mode)/.test(raw)) out.push({ kind: 'meta', text: raw })
      continue
    }
    if (raw.startsWith('+')) out.push({ kind: 'add', text: raw, b: b++ })
    else if (raw.startsWith('-')) out.push({ kind: 'del', text: raw, a: a++ })
    else if (raw.startsWith('\\')) out.push({ kind: 'meta', text: raw.slice(2) })
    else out.push({ kind: 'ctx', text: raw, a: a++, b: b++ })
  }
  // drop trailing empty context produced by the final newline
  while (out.length && out[out.length - 1].kind === 'ctx' && out[out.length - 1].text === '') out.pop()
  return out
}
