export type TokenKind = 'plain' | 'kw' | 'str' | 'num' | 'com' | 'fn' | 'type' | 'tag' | 'attr'

export interface SyntaxToken {
  text: string
  kind: TokenKind
}

const KW_JS = new Set([
  'async',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'from',
  'function',
  'get',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'of',
  'package',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'set',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'type',
  'typeof',
  'undefined',
  'var',
  'void',
  'while',
  'with',
  'yield',
  'as',
  'satisfies',
  'declare'
])

const KW_PY = new Set([
  'and',
  'as',
  'assert',
  'async',
  'await',
  'break',
  'class',
  'continue',
  'def',
  'del',
  'elif',
  'else',
  'except',
  'False',
  'finally',
  'for',
  'from',
  'global',
  'if',
  'import',
  'in',
  'is',
  'lambda',
  'None',
  'nonlocal',
  'not',
  'or',
  'pass',
  'raise',
  'return',
  'True',
  'try',
  'while',
  'with',
  'yield',
  'match',
  'case'
])

const KW_RUST = new Set([
  'as',
  'async',
  'await',
  'break',
  'const',
  'continue',
  'crate',
  'dyn',
  'else',
  'enum',
  'extern',
  'false',
  'fn',
  'for',
  'if',
  'impl',
  'in',
  'let',
  'loop',
  'match',
  'mod',
  'move',
  'mut',
  'pub',
  'ref',
  'return',
  'self',
  'Self',
  'static',
  'struct',
  'super',
  'trait',
  'true',
  'type',
  'unsafe',
  'use',
  'where',
  'while'
])

const KW_GO = new Set([
  'break',
  'case',
  'chan',
  'const',
  'continue',
  'default',
  'defer',
  'else',
  'fallthrough',
  'for',
  'func',
  'go',
  'goto',
  'if',
  'import',
  'interface',
  'map',
  'package',
  'range',
  'return',
  'select',
  'struct',
  'switch',
  'type',
  'var',
  'true',
  'false',
  'nil',
  'iota'
])

const KW_C = new Set([
  'auto',
  'bool',
  'break',
  'case',
  'catch',
  'char',
  'class',
  'const',
  'constexpr',
  'continue',
  'default',
  'delete',
  'do',
  'double',
  'else',
  'enum',
  'explicit',
  'export',
  'extern',
  'false',
  'float',
  'for',
  'goto',
  'if',
  'inline',
  'int',
  'long',
  'namespace',
  'new',
  'nullptr',
  'operator',
  'private',
  'protected',
  'public',
  'return',
  'short',
  'signed',
  'sizeof',
  'static',
  'struct',
  'switch',
  'template',
  'this',
  'throw',
  'true',
  'try',
  'typedef',
  'typename',
  'union',
  'unsigned',
  'using',
  'virtual',
  'void',
  'volatile',
  'while'
])

const KW_SH = new Set([
  'if',
  'then',
  'else',
  'elif',
  'fi',
  'for',
  'in',
  'do',
  'done',
  'while',
  'until',
  'case',
  'esac',
  'function',
  'return',
  'local',
  'export',
  'readonly',
  'set',
  'unset',
  'shift',
  'exit',
  'true',
  'false'
])

const KW_SQL = new Set([
  'SELECT',
  'FROM',
  'WHERE',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'CREATE',
  'TABLE',
  'ALTER',
  'DROP',
  'INDEX',
  'JOIN',
  'LEFT',
  'RIGHT',
  'INNER',
  'OUTER',
  'ON',
  'AS',
  'AND',
  'OR',
  'NOT',
  'NULL',
  'IS',
  'IN',
  'ORDER',
  'BY',
  'GROUP',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'UNION',
  'DISTINCT',
  'CASE',
  'WHEN',
  'THEN',
  'END'
])

type Lang = 'js' | 'py' | 'rust' | 'go' | 'c' | 'sh' | 'sql' | 'json' | 'css' | 'markup' | 'yaml' | 'plain'

export function detectLang(path: string): Lang {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (['ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts'].includes(ext)) return 'js'
  if (['svelte', 'html', 'htm', 'xml', 'svg', 'vue'].includes(ext)) return 'markup'
  if (['css', 'scss', 'less'].includes(ext)) return 'css'
  if (ext === 'json' || ext === 'jsonc') return 'json'
  if (ext === 'py' || ext === 'pyi') return 'py'
  if (ext === 'rs') return 'rust'
  if (ext === 'go') return 'go'
  if (['c', 'h', 'cpp', 'cc', 'hpp', 'java', 'kt', 'cs', 'swift'].includes(ext)) return 'c'
  if (['sh', 'bash', 'zsh', 'fish'].includes(ext)) return 'sh'
  if (ext === 'sql') return 'sql'
  if (['yml', 'yaml', 'toml'].includes(ext)) return 'yaml'
  return 'plain'
}

const KEYWORDS: Partial<Record<Lang, Set<string>>> = {
  js: KW_JS,
  markup: KW_JS,
  py: KW_PY,
  rust: KW_RUST,
  go: KW_GO,
  c: KW_C,
  sh: KW_SH,
  sql: KW_SQL
}

/**
 * Lightweight single-line syntax tokenizer designed for 60fps virtualized diffs.
 * Always returns tokens whose concatenated `.text` equals `line` verbatim.
 */
export function highlightLine(line: string, path: string): SyntaxToken[] {
  const lang = detectLang(path)
  if (lang === 'plain' || !line || line.length > 600) return [{ text: line, kind: 'plain' }]

  const kws = KEYWORDS[lang]
  const hashComment = lang === 'py' || lang === 'sh' || lang === 'yaml'
  const slashComment =
    lang === 'js' || lang === 'rust' || lang === 'go' || lang === 'c' || lang === 'css' || lang === 'markup' || lang === 'json'
  const dashComment = lang === 'sql'

  const out: SyntaxToken[] = []
  const push = (text: string, kind: TokenKind) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last && last.kind === kind) last.text += text
    else out.push({ text, kind })
  }

  let i = 0
  const n = line.length
  while (i < n) {
    const ch = line[i]

    // Comments
    if (slashComment && ch === '/' && line[i + 1] === '/') {
      push(line.slice(i), 'com')
      break
    }
    if (slashComment && ch === '/' && line[i + 1] === '*') {
      const end = line.indexOf('*/', i + 2)
      if (end === -1) {
        push(line.slice(i), 'com')
        break
      }
      push(line.slice(i, end + 2), 'com')
      i = end + 2
      continue
    }
    if (hashComment && ch === '#') {
      push(line.slice(i), 'com')
      break
    }
    if (dashComment && ch === '-' && line[i + 1] === '-') {
      push(line.slice(i), 'com')
      break
    }
    if (lang === 'markup' && line.startsWith('<!--', i)) {
      const end = line.indexOf('-->', i + 4)
      if (end === -1) {
        push(line.slice(i), 'com')
        break
      }
      push(line.slice(i, end + 3), 'com')
      i = end + 3
      continue
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === '`' && (lang === 'js' || lang === 'markup' || lang === 'go' || lang === 'sh'))) {
      let j = i + 1
      while (j < n && line[j] !== ch) {
        if (line[j] === '\\' && j + 1 < n) j += 2
        else j++
      }
      if (j < n) j++
      const str = line.slice(i, j)
      // In JSON, keys before ":" get attr styling
      if (lang === 'json' && /^\s*:/.test(line.slice(j))) push(str, 'attr')
      else push(str, 'str')
      i = j
      continue
    }

    // HTML/Svelte tags like <div or </button
    if (lang === 'markup' && ch === '<' && /[a-zA-Z/]/.test(line[i + 1] ?? '')) {
      const m = /^<\/?[a-zA-Z][\w:-]*/.exec(line.slice(i))
      if (m) {
        push(m[0], 'tag')
        i += m[0].length
        continue
      }
    }

    // Numbers
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z_$]/.test(line[i - 1]))) {
      const m = /^(?:0x[\da-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?)/.exec(line.slice(i))
      if (m) {
        push(m[0], 'num')
        i += m[0].length
        continue
      }
    }

    // Identifiers, keywords, types, functions
    if (/[a-zA-Z_$]/.test(ch)) {
      let j = i + 1
      while (j < n && /[\w$-]/.test(line[j]) && (lang === 'css' || lang === 'yaml' || line[j] !== '-')) j++
      const word = line.slice(i, j)
      const nextCh = line[j]
      if (lang === 'yaml' && nextCh === ':') {
        push(word, 'attr')
      } else if (lang === 'css' && nextCh === ':') {
        push(word, 'attr')
      } else if (kws?.has(lang === 'sql' ? word.toUpperCase() : word)) {
        push(word, 'kw')
      } else if (nextCh === '(') {
        push(word, 'fn')
      } else if (/^[A-Z][a-zA-Z0-9_]*$/.test(word) && word.length > 1) {
        push(word, 'type')
      } else {
        push(word, 'plain')
      }
      i = j
      continue
    }

    push(ch, 'plain')
    i++
  }
  return out
}
