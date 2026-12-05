/**
 * Checks a resolved conflict file before it is marked as resolved: things that slip in
 * easily while merging and that git itself does not notice. Each check compares with the
 * two sides, so a file that was already odd before the merge is not blamed on it.
 *
 * - leftover conflict markers
 * - JSON that no longer parses, or keys that now appear twice in one object
 * - an import line that is now there twice (typical after "both")
 * - a function/class/const declared twice where each side had it once
 * - brackets that no longer balance although both sides did
 *
 * Pure functions, shared by the window (before saving) and the tests.
 */
import { IMPORT } from './conflict.ts'

export type IssueKind = 'markers' | 'json' | 'duplicate-key' | 'duplicate-import' | 'duplicate-decl' | 'brackets'

export interface Issue {
  kind: IssueKind
  /** 1-based line in the result, when it points at one */
  line?: number
  /** the name, key or import concerned, or the parser message */
  detail?: string
}

export interface Sides {
  ours: string | null
  theirs: string | null
}

const ext = (path: string) => {
  const name = path.split('/').pop() ?? path
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** JSON files that allow comments and trailing commas, so a strict parse would be wrong. */
const looseJson = (path: string) =>
  /(^|\/)(tsconfig|jsconfig)[^/]*\.json$|(^|\/)\.vscode\/|\.jsonc$|(^|\/)\.(eslintrc|babelrc)(\.json)?$/.test(path)

type Family = 'c' | 'hash' | null
/** Comment style for the bracket scanner; null = no bracket or declaration checks. */
function family(path: string): Family {
  const e = ext(path)
  if (
    [
      'js',
      'mjs',
      'cjs',
      'jsx',
      'ts',
      'mts',
      'cts',
      'tsx',
      'java',
      'kt',
      'kts',
      'swift',
      'go',
      'rs',
      'c',
      'h',
      'cc',
      'cpp',
      'hpp',
      'cs',
      'scala',
      'dart',
      'php',
      'css',
      'scss',
      'less',
      'json'
    ].includes(e)
  )
    return 'c'
  if (['py', 'rb', 'sh', 'bash', 'zsh', 'pl', 'r'].includes(e)) return 'hash'
  return null
}

const splitLines = (s: string) => s.split('\n')

/** Lines that are conflict markers. `=======` alone is a heading underline in Markdown, so it counts only next to the others. */
function markerLines(text: string): number[] {
  const ls = splitLines(text)
  const hard = ls.flatMap((l, i) => (/^(<{7}|>{7})( |$)/.test(l) || /^\|{7}( |$)/.test(l) ? [i + 1] : []))
  if (!hard.length) return []
  const sep = ls.flatMap((l, i) => (/^={7}$/.test(l) ? [i + 1] : []))
  return [...hard, ...sep].sort((a, b) => a - b)
}

function lineAt(text: string, offset: number): number {
  let n = 1
  for (let i = 0; i < offset && i < text.length; i++) if (text[i] === '\n') n++
  return n
}

/** Parse error of strict JSON with its line, or null. */
function jsonError(text: string): Issue | null {
  if (!text.trim()) return null
  try {
    JSON.parse(text)
    return null
  } catch (e) {
    const msg = (e as Error).message
    const pos = /position (\d+)/.exec(msg)
    const line = /line (\d+)/.exec(msg)
    return { kind: 'json', detail: msg, ...(pos ? { line: lineAt(text, Number(pos[1])) } : line ? { line: Number(line[1]) } : {}) }
  }
}

/** Keys that appear twice in the same JSON object (JSON.parse silently keeps the last one). */
export function duplicateJsonKeys(text: string): { key: string; line: number }[] {
  const out: { key: string; line: number }[] = []
  const stack: (Set<string> | null)[] = [] // null = array
  let expectKey = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      let s = ''
      for (; j < text.length && text[j] !== '"'; j++) {
        if (text[j] === '\\') {
          s += text[j] + (text[j + 1] ?? '')
          j++
        } else s += text[j]
      }
      const top = stack[stack.length - 1]
      if (top && expectKey) {
        let k = j + 1
        while (k < text.length && /\s/.test(text[k])) k++
        if (text[k] === ':') {
          if (top.has(s)) out.push({ key: s, line: lineAt(text, i) })
          top.add(s)
          expectKey = false
        }
      }
      i = j
    } else if (c === '{') {
      stack.push(new Set())
      expectKey = true
    } else if (c === '[') {
      stack.push(null)
      expectKey = false
    } else if (c === '}' || c === ']') {
      stack.pop()
      expectKey = false
    } else if (c === ',') expectKey = stack[stack.length - 1] instanceof Set
  }
  return out
}

/** Exact import lines (trimmed) with how often each occurs, and where the second one is. */
function importCounts(text: string): Map<string, { n: number; line: number }> {
  const m = new Map<string, { n: number; line: number }>()
  splitLines(text).forEach((l, i) => {
    if (!IMPORT.test(l)) return
    const k = l.trim()
    const e = m.get(k)
    if (e) {
      if (e.n === 1) e.line = i + 1
      e.n++
    } else m.set(k, { n: 1, line: i + 1 })
  })
  return m
}

const DECL = [
  /^(\s*)(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*[(<]/,
  /^(\s*)(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:const|let|var|class|interface|enum)\s+([A-Za-z_$][\w$]*)/,
  /^(\s*)(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/,
  /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/,
  /^(\s*)class\s+([A-Za-z_]\w*)\s*[:(]/,
  /^()func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*\(/,
  /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/
]

/** Declarations keyed by indentation and name (methods of different classes share a name but not usually with the same body twice). */
function declCounts(text: string): Map<string, { n: number; line: number; name: string }> {
  const m = new Map<string, { n: number; line: number; name: string }>()
  splitLines(text).forEach((l, i) => {
    for (const re of DECL) {
      const r = re.exec(l)
      if (!r) continue
      // overload signatures (`function f(a: string): void;`) are meant to repeat
      if (/;\s*$/.test(l) && /function/.test(l)) return
      const k = `${r[1].length}:${r[2]}`
      const e = m.get(k)
      if (e) {
        if (e.n === 1) e.line = i + 1
        e.n++
      } else m.set(k, { n: 1, line: i + 1, name: r[2] })
      return
    }
  })
  return m
}

/** Net open brackets per kind, ignoring strings and comments; null if the scan is unsure (unterminated string). */
export function bracketBalance(text: string, fam: Exclude<Family, null>): [number, number, number] | null {
  let round = 0
  let square = 0
  let curly = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    const n = text[i + 1]
    if (fam === 'c' && c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (fam === 'c' && c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end === -1) return null
      i = end + 1
    } else if (fam === 'hash' && c === '#') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '"' || c === "'" || c === '`') {
      // a quote that ends at the line (except template strings) – apostrophes in comments of unknown languages end here too
      let j = i + 1
      for (; j < text.length; j++) {
        if (text[j] === '\\') j++
        else if (text[j] === c) break
        else if (text[j] === '\n' && c !== '`') break
      }
      if (j >= text.length) return null
      i = j
    } else if (c === '(') round++
    else if (c === ')') round--
    else if (c === '[') square++
    else if (c === ']') square--
    else if (c === '{') curly++
    else if (c === '}') curly--
  }
  return [round, square, curly]
}

const balanced = (b: [number, number, number] | null) => !!b && b[0] === 0 && b[1] === 0 && b[2] === 0

/**
 * Everything worth a second look in `result`, the resolved content of `path`.
 * `sides` are the full files of both sides (stage 2 and 3); null when a side has no such file.
 */
export function checkResolved(path: string, result: string, sides: Sides): Issue[] {
  const issues: Issue[] = []
  for (const line of markerLines(result)) issues.push({ kind: 'markers', line })
  if (issues.length) return issues // the rest would only report the markers again

  const sideTexts = [sides.ours, sides.theirs].filter((s): s is string => s !== null)
  const e = ext(path)

  if (e === 'json' && !looseJson(path)) {
    // a side that is not strict JSON either (comments, JSON5…) says this file is not meant to be strict
    if (sideTexts.every((s) => !jsonError(s))) {
      const err = jsonError(result)
      if (err) issues.push(err)
      else {
        const before = new Set(sideTexts.flatMap((s) => duplicateJsonKeys(s).map((d) => d.key)))
        for (const d of duplicateJsonKeys(result))
          if (!before.has(d.key)) issues.push({ kind: 'duplicate-key', line: d.line, detail: d.key })
      }
    }
    return issues
  }

  const most = <T extends { n: number }>(maps: Map<string, T>[], k: string) => Math.max(0, ...maps.map((m) => m.get(k)?.n ?? 0))

  const sideImports = sideTexts.map(importCounts)
  for (const [k, v] of importCounts(result))
    if (v.n > 1 && v.n > most(sideImports, k)) issues.push({ kind: 'duplicate-import', line: v.line, detail: k })

  const fam = family(path)
  if (!fam) return issues

  const sideDecls = sideTexts.map(declCounts)
  for (const [k, v] of declCounts(result))
    if (v.n > 1 && v.n > most(sideDecls, k)) issues.push({ kind: 'duplicate-decl', line: v.line, detail: v.name })

  if (sideTexts.length && sideTexts.every((s) => balanced(bracketBalance(s, fam)))) {
    const b = bracketBalance(result, fam)
    if (b && !balanced(b)) issues.push({ kind: 'brackets', detail: b[2] ? '{}' : b[0] ? '()' : '[]' })
  }
  return issues
}
