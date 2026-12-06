/**
 * A small line-based syntax highlighter for diffs: keywords, strings, comments, numbers,
 * types and functions for the common languages. It works line by line (diff lines come
 * out of order), so constructs spanning lines are only guessed at (block comments).
 */

export type TokenKind = 'kw' | 'str' | 'com' | 'num' | 'type' | 'fn' | 'tag' | 'attr' | 'key' | 'punct'
export interface Token {
  text: string
  kind: TokenKind | null
}

interface Lang {
  keywords: Set<string>
  /** line comment starts */
  line: string[]
  /** block comment delimiters */
  block?: [string, string]
  /** string quotes */
  quotes: string[]
  /** capitalized words are types */
  types?: boolean
  /** markup: <tag attr="…"> */
  markup?: boolean
  /** "key": / key: at the start of a line (JSON, YAML) */
  keys?: boolean
}

const words = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

const C_LIKE =
  'if else for while do switch case default break continue return goto try catch finally throw new delete this true false null void'
const JS = words(
  `${C_LIKE} var let const function class extends super import export from as async await yield typeof instanceof in of static get set undefined interface type enum implements private protected public readonly declare namespace abstract satisfies keyof infer is never unknown any`
)
const PY = words(
  'def class return if elif else for while in not and or is None True False import from as with try except finally raise lambda yield pass break continue global nonlocal assert del async await match case self'
)
const GO = words(
  'package import func return if else for range switch case default break continue go defer select chan map struct interface type var const nil true false fallthrough goto'
)
const RUST = words(
  'fn let mut const static struct enum impl trait for in while loop if else match return break continue use mod pub crate self Self super as where move ref true false async await dyn unsafe extern type'
)
const JAVA = words(
  `${C_LIKE} class interface enum extends implements import package public private protected static final abstract synchronized volatile transient native throws instanceof var val fun object when is in out override open data sealed companion lateinit suspend internal`
)
const CS = words(
  `${C_LIKE} class struct interface enum namespace using public private protected internal static readonly const sealed abstract virtual override async await var is as in out ref base string int bool`
)
const CPP = words(
  `${C_LIKE} int char float double long short unsigned signed bool auto const static struct union enum typedef sizeof extern inline volatile register class public private protected virtual template typename namespace using nullptr include define ifdef ifndef endif pragma`
)
const SWIFT = words(
  `${C_LIKE} func let var class struct enum protocol extension import guard defer in where self Self nil init deinit public private fileprivate internal open static override mutating inout throws rethrows async await some any`
)
const RUBY = words(
  'def class module end if elsif else unless while until for in do return yield begin rescue ensure raise then case when self nil true false and or not require attr_accessor attr_reader lambda proc puts'
)
const SH = words(
  'if then else elif fi for while until do done case esac in function return local export echo exit set unset source alias cd'
)
const CSS = words('important media import keyframes from to and not only supports')
const SQL = words(
  'select from where and or not insert into values update set delete create table drop alter add index join left right inner outer on group by order having limit offset as distinct union all null is in like between primary key foreign references default'
)
const PHP = words(
  `${C_LIKE} function class public private protected static echo array foreach as use namespace extends implements interface fn match`
)

const LANGS: Record<string, Lang> = {
  js: { keywords: JS, line: ['//'], block: ['/*', '*/'], quotes: ['"', "'", '`'], types: true },
  py: { keywords: PY, line: ['#'], quotes: ['"', "'"], types: true },
  go: { keywords: GO, line: ['//'], block: ['/*', '*/'], quotes: ['"', '`', "'"], types: true },
  rust: { keywords: RUST, line: ['//'], block: ['/*', '*/'], quotes: ['"'], types: true },
  java: { keywords: JAVA, line: ['//'], block: ['/*', '*/'], quotes: ['"', "'"], types: true },
  cs: { keywords: CS, line: ['//'], block: ['/*', '*/'], quotes: ['"', "'"], types: true },
  cpp: { keywords: CPP, line: ['//', '#'], block: ['/*', '*/'], quotes: ['"', "'"], types: true },
  swift: { keywords: SWIFT, line: ['//'], block: ['/*', '*/'], quotes: ['"'], types: true },
  ruby: { keywords: RUBY, line: ['#'], quotes: ['"', "'"], types: true },
  sh: { keywords: SH, line: ['#'], quotes: ['"', "'"] },
  css: { keywords: CSS, line: [], block: ['/*', '*/'], quotes: ['"', "'"], keys: true },
  sql: { keywords: SQL, line: ['--'], block: ['/*', '*/'], quotes: ["'", '"'] },
  php: { keywords: PHP, line: ['//', '#'], block: ['/*', '*/'], quotes: ['"', "'"], types: true },
  json: { keywords: words('true false null'), line: [], quotes: ['"'], keys: true },
  yaml: { keywords: words('true false null yes no on off'), line: ['#'], quotes: ['"', "'"], keys: true },
  toml: { keywords: words('true false'), line: ['#'], quotes: ['"', "'"], keys: true },
  markup: { keywords: new Set(), line: [], block: ['<!--', '-->'], quotes: ['"', "'"], markup: true }
}

const EXT: Record<string, string> = {
  js: 'js',
  mjs: 'js',
  cjs: 'js',
  jsx: 'js',
  ts: 'js',
  mts: 'js',
  cts: 'js',
  tsx: 'js',
  svelte: 'js',
  vue: 'js',
  py: 'py',
  pyi: 'py',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'java',
  kts: 'java',
  scala: 'java',
  groovy: 'java',
  gradle: 'java',
  dart: 'java',
  cs: 'cs',
  c: 'cpp',
  h: 'cpp',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  m: 'cpp',
  mm: 'cpp',
  swift: 'swift',
  rb: 'ruby',
  rake: 'ruby',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  fish: 'sh',
  css: 'css',
  scss: 'css',
  sass: 'css',
  less: 'css',
  sql: 'sql',
  php: 'php',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  html: 'markup',
  htm: 'markup',
  xml: 'markup',
  svg: 'markup',
  plist: 'markup',
  xaml: 'markup'
}
const NAMES: Record<string, string> = {
  dockerfile: 'sh',
  makefile: 'sh',
  gemfile: 'ruby',
  rakefile: 'ruby',
  '.bashrc': 'sh',
  '.zshrc': 'sh'
}

/** The language of a file path, or null if it is not one we highlight. */
export function langFor(path: string): string | null {
  const base = path.split(/[\\/]/).pop()?.toLowerCase() ?? ''
  if (NAMES[base]) return NAMES[base]
  const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : ''
  return EXT[ext] ?? null
}

const IDENT = /[A-Za-z_$][\w$]*/y
const NUMBER = /(?:0x[\da-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)[a-zA-Z]*/y

/** Splits one line of code into tokens. */
export function tokenize(line: string, lang: string | null): Token[] {
  const L = lang ? LANGS[lang] : undefined
  if (!L || line.length > 2000) return [{ text: line, kind: null }]
  const out: Token[] = []
  const push = (text: string, kind: TokenKind | null) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last && last.kind === kind) last.text += text
    else out.push({ text, kind })
  }
  // a line inside a block comment (" * foo" or a lone "*/")
  if (L.block && L.block[0] === '/*' && /^\s*\*(?!\w)/.test(line) && !line.includes('/*')) return [{ text: line, kind: 'com' }]

  let i = 0
  let lineStart = true
  if (L.keys) {
    const m = /^(\s*-?\s*)("(?:[^"\\]|\\.)*"|[\w.$-]+)(\s*:)(?!:)/.exec(line)
    if (m) {
      push(m[1], null)
      push(m[2], 'key')
      push(m[3], 'punct')
      i = m[0].length
      lineStart = false
    }
  }
  while (i < line.length) {
    const ch = line[i]
    const rest = line.slice(i)
    // comments
    if (L.block && rest.startsWith(L.block[0])) {
      const end = line.indexOf(L.block[1], i + L.block[0].length)
      const stop = end === -1 ? line.length : end + L.block[1].length
      push(line.slice(i, stop), 'com')
      i = stop
      continue
    }
    const lc = L.line.find((c) => rest.startsWith(c))
    if (lc && (lc !== '#' || lang !== 'cpp' || lineStart) && !(lc === '#' && lang === 'sh' && i > 0 && /\S/.test(line[i - 1]))) {
      if (lang === 'cpp' && lc === '#') {
        // preprocessor directive: keyword, then the rest as normal code
        const m = /^#\s*\w+/.exec(rest)
        push(m ? m[0] : '#', 'kw')
        i += m ? m[0].length : 1
        lineStart = false
        continue
      }
      push(rest, 'com')
      break
    }
    // markup
    if (L.markup && ch === '<') {
      const m = /^<\/?[\w:-]+/.exec(rest)
      if (m) {
        push(m[0][1] === '/' ? '</' : '<', 'punct')
        push(m[0].slice(m[0][1] === '/' ? 2 : 1), 'tag')
        i += m[0].length
        lineStart = false
        continue
      }
    }
    if (L.markup && /[\w:-]/.test(ch) && /^[\w:-]+=/.test(rest)) {
      const name = /^[\w:-]+/.exec(rest)![0]
      push(name, 'attr')
      i += name.length
      continue
    }
    // strings
    if (L.quotes.includes(ch)) {
      let j = i + 1
      while (j < line.length && line[j] !== ch) j += line[j] === '\\' ? 2 : 1
      push(line.slice(i, Math.min(j + 1, line.length)), 'str')
      i = j + 1
      lineStart = false
      continue
    }
    // numbers (not inside identifiers)
    if (/\d/.test(ch) && !(i > 0 && /[\w$]/.test(line[i - 1]))) {
      NUMBER.lastIndex = i
      const m = NUMBER.exec(line)
      if (m) {
        push(m[0], 'num')
        i += m[0].length
        lineStart = false
        continue
      }
    }
    // identifiers
    if (/[A-Za-z_$]/.test(ch) && !L.markup) {
      IDENT.lastIndex = i
      const w = IDENT.exec(line)![0]
      const kw = L.keywords.has(w) || (lang === 'sql' && L.keywords.has(w.toLowerCase()))
      const next = line.slice(i + w.length).match(/^\s*(.)/)?.[1]
      const kind: TokenKind | null = kw ? 'kw' : next === '(' ? 'fn' : L.types && /^[A-Z][a-z0-9]/.test(w) ? 'type' : null
      push(w, kind)
      i += w.length
      lineStart = false
      continue
    }
    if (!/\s/.test(ch)) lineStart = false
    push(ch, null)
    i++
  }
  return out
}

export interface Piece {
  text: string
  kind: TokenKind | null
  changed: boolean
}

/**
 * Lays syntax tokens over the changed/unchanged word spans of a line, so both can be shown:
 * every piece has a token kind and the changed flag of the span it is in.
 */
export function overlay(tokens: Token[], spans: { text: string; changed: boolean }[]): Piece[] {
  const out: Piece[] = []
  let ti = 0
  let toff = 0
  for (const sp of spans) {
    let left = sp.text.length
    while (left > 0 && ti < tokens.length) {
      const t = tokens[ti]
      const take = Math.min(left, t.text.length - toff)
      out.push({ text: t.text.slice(toff, toff + take), kind: t.kind, changed: sp.changed })
      toff += take
      left -= take
      if (toff >= t.text.length) {
        ti++
        toff = 0
      }
    }
  }
  return out
}
