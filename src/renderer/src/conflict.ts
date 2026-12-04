export type Choice = 'ours' | 'theirs' | 'both' | null

export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'conflict'; ours: string; base?: string; theirs: string; oursLabel: string; theirsLabel: string }

/** Splits a file with conflict markers into plain text and conflict blocks. */
export function parseConflicts(content: string): Part[] {
  const lines = content.split(/(?<=\n)/)
  const parts: Part[] = []
  let text = ''
  let i = 0
  while (i < lines.length) {
    const l = lines[i]
    if (!l.startsWith('<<<<<<<')) {
      text += l
      i++
      continue
    }
    // find the matching markers; give up (treat as text) if incomplete
    let j = i + 1
    let ours = ''
    let base = ''
    let hasBase = false
    let theirs = ''
    let stage: 'ours' | 'base' | 'theirs' = 'ours'
    let end = -1
    for (; j < lines.length; j++) {
      const m = lines[j]
      if (stage !== 'theirs' && m.startsWith('|||||||')) {
        stage = 'base'
        hasBase = true
      } else if (stage !== 'theirs' && /^=======\r?\n?$/.test(m)) stage = 'theirs'
      else if (stage === 'theirs' && m.startsWith('>>>>>>>')) {
        end = j
        break
      } else if (stage === 'ours') ours += m
      else if (stage === 'base') base += m
      else if (stage === 'theirs') theirs += m
    }
    if (end === -1) {
      text += l
      i++
      continue
    }
    if (text) parts.push({ kind: 'text', text })
    text = ''
    parts.push({
      kind: 'conflict',
      ours,
      ...(hasBase ? { base } : {}),
      theirs,
      oursLabel: l.slice(7).trim() || 'HEAD',
      theirsLabel: lines[end].slice(7).trim() || 'eingehend',
    })
    i = end + 1
  }
  if (text) parts.push({ kind: 'text', text })
  return parts
}

export function resolveText(parts: Part[], choices: Choice[]): string {
  return parts
    .map((p, i) => {
      if (p.kind === 'text') return p.text
      const c = choices[i]
      return c === 'ours' ? p.ours : c === 'theirs' ? p.theirs : p.ours + p.theirs
    })
    .join('')
}
