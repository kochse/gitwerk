/**
 * Conflict markers in a file: parsing, counting, finding the lines of each side,
 * and spotting conflicts that need no human decision (same change on both sides,
 * whitespace only, import order). Shared by the main process and the window.
 */

export type Choice = 'ours' | 'theirs' | 'both' | null

export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'conflict'; ours: string; base?: string; theirs: string; oursLabel: string; theirsLabel: string }

export type ConflictBlock = Extract<Part, { kind: 'conflict' }>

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
      theirsLabel: lines[end].slice(7).trim() || 'eingehend'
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

const lineCount = (t: string) => (t ? t.replace(/\n$/, '').split('\n').length : 0)

/**
 * Line ranges (1-based, inclusive) of each conflict block in the "ours" and "theirs"
 * version of the file. Text between blocks is the same in both versions. A side that is
 * empty in a block has no range (null).
 */
export function blockRanges(parts: Part[]): ({ ours: [number, number] | null; theirs: [number, number] | null } | null)[] {
  let o = 1
  let t = 1
  return parts.map((p) => {
    if (p.kind === 'text') {
      const n = lineCount(p.text)
      o += n
      t += n
      return null
    }
    const no = lineCount(p.ours)
    const nt = lineCount(p.theirs)
    const r = { ours: no ? ([o, o + no - 1] as [number, number]) : null, theirs: nt ? ([t, t + nt - 1] as [number, number]) : null }
    o += no
    t += nt
    return r
  })
}

// ---- conflicts that need no decision -------------------------------------------------

/**
 * What kind of conflict a block is, from its sides and the merge base:
 * both sides changed the same lines, both added something at the same place,
 * or one side deleted lines the other changed. Null without a base when both sides have text.
 */
export type ConflictKind = 'both-changed' | 'both-added' | 'deleted-ours' | 'deleted-theirs'

export function conflictKind(ours: string, theirs: string, base: string | null | undefined): ConflictKind | null {
  if (!ours.trim() && theirs.trim()) return 'deleted-ours'
  if (!theirs.trim() && ours.trim()) return 'deleted-theirs'
  if (base == null) return null
  return base.trim() ? 'both-changed' : 'both-added'
}

/**
 * Gives each conflict block of `parts` its merge-base text, taken from a diff3 rendering
 * of the same conflict (e.g. `git merge-file --zdiff3`). Blocks are matched by their two
 * sides, so a file the user already partly resolved still gets the bases of its open blocks.
 */
export function blockBases(parts: Part[], diff3: Part[]): (string | null)[] {
  const pool = diff3.filter((p): p is ConflictBlock => p.kind === 'conflict' && p.base !== undefined)
  return parts
    .filter((p): p is ConflictBlock => p.kind === 'conflict')
    .map((b) => {
      const i = pool.findIndex((d) => d.ours === b.ours && d.theirs === b.theirs)
      if (i === -1) return null
      const [hit] = pool.splice(i, 1)
      return hit.base ?? null
    })
}

export type TrivialKind = 'same' | 'whitespace' | 'imports'

export interface Trivial {
  kind: TrivialKind
  /** the resolved text for the block */
  text: string
}

export const IMPORT =
  /^\s*(import\s|from\s+\S+\s+import\s|export\s+(\*|\{[^}]*\})\s+from\s|const\s+\w+\s*=\s*require\(|use\s+[\w:]+;|#include\s|require\s|require_relative\s)/
const noWs = (s: string) => s.replace(/\s+/g, '')
const splitLines = (s: string) => (s ? s.replace(/\n$/, '').split('\n') : [])

/**
 * A resolution for a block that needs no human judgement, or null:
 * - both sides made the same change,
 * - the sides differ only in whitespace (ours is kept),
 * - both sides only add/reorder import lines (all imports of both sides, ours first).
 */
export function trivialResolution(b: ConflictBlock): Trivial | null {
  if (b.ours === b.theirs) return { kind: 'same', text: b.ours }
  if (noWs(b.ours) === noWs(b.theirs)) return { kind: 'whitespace', text: b.ours }
  const o = splitLines(b.ours).filter((l) => l.trim())
  const t = splitLines(b.theirs).filter((l) => l.trim())
  if (o.length && t.length && [...o, ...t].every((l) => IMPORT.test(l))) {
    const seen = new Set<string>()
    const merged = [...o, ...t].filter((l) => {
      const k = l.trim()
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    const eol = b.ours.endsWith('\n') || b.theirs.endsWith('\n') ? '\n' : ''
    return { kind: 'imports', text: merged.join('\n') + eol }
  }
  return null
}

/** The file with every trivial block resolved; `left` counts the blocks still open. */
export function resolveTrivial(content: string): { text: string; resolved: number; left: number } {
  let resolved = 0
  let left = 0
  const text = parseConflicts(content)
    .map((p) => {
      if (p.kind === 'text') return p.text
      const t = trivialResolution(p)
      if (t) {
        resolved++
        return t.text
      }
      left++
      return `<<<<<<< ${p.oursLabel}\n${p.ours}${p.base !== undefined ? `||||||| base\n${p.base}` : ''}=======\n${p.theirs}>>>>>>> ${p.theirsLabel}\n`
    })
    .join('')
  return { text, resolved, left }
}

// ---- lockfiles ---------------------------------------------------------------------------

export interface LockfileTool {
  /** the manifest the lockfile is derived from; it must be resolved first */
  manifest: string
  /** program and arguments that rewrite only the lockfile (no install scripts) */
  cmd: string[]
}

const LOCKFILES: Record<string, LockfileTool> = {
  'package-lock.json': {
    manifest: 'package.json',
    cmd: ['npm', 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']
  },
  'npm-shrinkwrap.json': {
    manifest: 'package.json',
    cmd: ['npm', 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund']
  },
  'pnpm-lock.yaml': { manifest: 'package.json', cmd: ['pnpm', 'install', '--lockfile-only', '--ignore-scripts'] },
  'yarn.lock': { manifest: 'package.json', cmd: ['yarn', 'install', '--mode', 'update-lockfile'] },
  'bun.lock': { manifest: 'package.json', cmd: ['bun', 'install', '--lockfile-only', '--ignore-scripts'] },
  'Cargo.lock': { manifest: 'Cargo.toml', cmd: ['cargo', 'generate-lockfile'] }
}

/** How to regenerate a lockfile at `path`, or null if it is not a known lockfile. */
export function lockfileTool(path: string): LockfileTool | null {
  const name = path.split('/').pop() ?? path
  const t = LOCKFILES[name]
  if (!t) return null
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
  return { manifest: dir + t.manifest, cmd: t.cmd }
}

/** PR number mentioned in a commit subject ("… (#42)", "Merge pull request #42 …"). */
export function prNumberIn(subject: string): number | null {
  const m = /\(#(\d+)\)\s*$/.exec(subject) ?? /^Merge pull request #(\d+)/.exec(subject)
  return m ? Number(m[1]) : null
}

// ---- merge commit message ----------------------------------------------------------------

/**
 * The commit message git prepared (MERGE_MSG) without its comment lines, followed by a
 * section on how each conflicted file was resolved. Without notes the message is unchanged.
 */
export function messageWithNotes(prepared: string, notes: Record<string, string>, heading: string): string {
  const body = prepared
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('\n')
    .replace(/\s+$/, '')
  const files = Object.keys(notes).sort()
  if (!files.length) return body + '\n'
  return `${body}\n\n${heading}\n${files.map((f) => `- ${f}${notes[f] ? `: ${notes[f]}` : ''}`).join('\n')}\n`
}
