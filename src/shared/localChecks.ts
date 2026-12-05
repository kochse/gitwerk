import type { LocalCheck, LocalChecksRun } from './types'
import { tr } from './i18n.ts'

/**
 * Local checks: shell commands from `.gitwerk/checks.json`, run one after another in a
 * temporary worktree and reported to GitHub as the commit status `gitwerk/local`.
 * This file holds the pure parts (config, workflow suggestion, run state, status mapping).
 */

/** Where the configuration lives, relative to the repository root. */
export const CONFIG_PATH = '.gitwerk/checks.json'
/** Context of the commit status on GitHub. */
export const STATUS_CONTEXT = 'gitwerk/local'
/** Most checks in one configuration. */
export const MAX_CHECKS = 50
/** Most characters of output kept per run; older output drops off the top. */
export const MAX_LOG = 200_000

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** A name for a command without one: `npm run typecheck` → typecheck, else the first line. */
export function defaultName(run: string): string {
  const first = run.trim().split('\n')[0].trim()
  const m = /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)\s*$/.exec(first)
  if (m && !['ci', 'install', 'i'].includes(m[1])) return m[1]
  return clip(first, 40) || 'check'
}

/** Makes names unique: a second "test" becomes "test (2)". */
function uniqueNames(list: LocalCheck[]): LocalCheck[] {
  const seen = new Map<string, number>()
  return list.map((c) => {
    const n = (seen.get(c.name) ?? 0) + 1
    seen.set(c.name, n)
    return n === 1 ? c : { ...c, name: `${c.name} (${n})` }
  })
}

/** Reads `.gitwerk/checks.json`; throws an explanation when it is not a valid configuration. */
export function parseChecksConfig(text: string): LocalCheck[] {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    throw new Error(tr('{file} ist kein gültiges JSON: {error}', { file: CONFIG_PATH, error: e instanceof Error ? e.message : String(e) }))
  }
  const list = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { checks?: unknown }).checks : undefined
  if (!Array.isArray(list))
    throw new Error(
      tr('{file} braucht eine Liste „checks“, z. B. {example}', {
        file: CONFIG_PATH,
        example: '{ "checks": [{ "name": "test", "run": "npm test" }] }'
      })
    )
  if (list.length > MAX_CHECKS) throw new Error(tr('Höchstens {n} Checks pro Repository.', { n: MAX_CHECKS }))
  const out = list.map((c, i): LocalCheck => {
    const o = (c && typeof c === 'object' ? c : {}) as { name?: unknown; run?: unknown }
    const run = typeof o.run === 'string' ? o.run.trim() : ''
    if (!run) throw new Error(tr('Check {n} in {file} hat kein Kommando („run“).', { n: i + 1, file: CONFIG_PATH }))
    const name = typeof o.name === 'string' && o.name.trim() ? clip(o.name.trim(), 80) : defaultName(run)
    return { name, run }
  })
  return uniqueNames(out)
}

/** The file content for a list of checks. */
export function serializeChecksConfig(checks: LocalCheck[]): string {
  return JSON.stringify({ checks: checks.map((c) => ({ name: c.name, run: c.run })) }, null, 2) + '\n'
}

// ---- suggestion from GitHub Actions workflows -------------------------------------------

const indentOf = (l: string) => l.length - l.trimStart().length

/** A plain YAML scalar without quotes and trailing comment. */
function scalar(v: string): string {
  const t = v.trim()
  if (t.startsWith("'")) return t.replace(/^'((?:[^']|'')*)'.*$/, '$1').replace(/''/g, "'")
  if (t.startsWith('"')) {
    try {
      return JSON.parse(t.replace(/^("(?:[^"\\]|\\.)*").*$/, '$1')) as string
    } catch {
      return t.slice(1, -1)
    }
  }
  return t.replace(/\s+#.*$/, '')
}

/**
 * The list items of a YAML document with their keys (`- name: x` / `  run: y`), as far as a
 * workflow needs: plain scalars and block scalars (`|`, `>`). Not a full YAML parser.
 */
function listItems(yaml: string): Record<string, string>[] {
  const lines = yaml.replace(/\r\n?/g, '\n').split('\n')
  const items: Record<string, string>[] = []
  let item: Record<string, string> | null = null
  let col = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const ind = indentOf(line)
    let rest: string
    const dash = /^(\s*)-\s+(.*)$/.exec(line)
    if (dash) {
      item = {}
      items.push(item)
      col = dash[1].length + line.slice(dash[1].length).match(/^-\s+/)![0].length
      rest = dash[2]
    } else if (item && ind === col) {
      rest = line.trim()
    } else {
      if (item && ind < col) item = null
      continue
    }
    const kv = /^([\w-]+):(?:\s+(.*)|\s*)$/.exec(rest)
    if (!kv) continue
    const key = kv[1]
    const value = kv[2] ?? ''
    if (/^[|>][-+0-9]*\s*(#.*)?$/.test(value.trim())) {
      // block scalar: the following lines that are indented deeper than the key
      const body: string[] = []
      while (i + 1 < lines.length && (!lines[i + 1].trim() || indentOf(lines[i + 1]) > col)) body.push(lines[++i])
      while (body.length && !body[body.length - 1].trim()) body.pop()
      const cut = Math.min(...body.filter((l) => l.trim()).map(indentOf))
      const text = body.map((l) => l.slice(Number.isFinite(cut) ? cut : 0))
      item[key] = value.trim().startsWith('>') ? text.join(' ').replace(/\s+/g, ' ').trim() : text.join('\n').trim()
    } else item[key] = scalar(value)
  }
  return items
}

/** The `run:` steps of one workflow file as checks. Steps with `${{ … }}` cannot run outside Actions and are left out. */
export function workflowRunSteps(yaml: string): LocalCheck[] {
  const out: LocalCheck[] = []
  for (const it of listItems(yaml)) {
    const run = it.run?.trim()
    if (!run || run.includes('${{')) continue
    const dir = it['working-directory']?.trim()
    const cmd = dir && !dir.includes('${{') ? `cd ${JSON.stringify(dir)} && ${run}` : run
    out.push({ name: it.name?.trim() ? clip(it.name.trim(), 80) : defaultName(run), run: cmd })
  }
  return out
}

/** Suggested checks from all workflow files: every distinct `run:` step once, in file order. */
export function suggestFromWorkflows(files: { name: string; text: string }[]): LocalCheck[] {
  const seen = new Set<string>()
  const out: LocalCheck[] = []
  for (const f of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    for (const c of workflowRunSteps(f.text)) {
      if (seen.has(c.run)) continue
      seen.add(c.run)
      out.push(c)
    }
  }
  return uniqueNames(out.slice(0, MAX_CHECKS))
}

// ---- run state ------------------------------------------------------------------------

export function newChecksRun(path: string, sha: string, branch: string | null, checks: LocalCheck[], now = Date.now()): LocalChecksRun {
  return {
    path,
    sha,
    branch,
    running: true,
    startedAt: now,
    endedAt: null,
    outcome: null,
    checks: checks.map((c) => ({ name: c.name, run: c.run, status: 'pending', startedAt: null, endedAt: null, exitCode: null })),
    log: '',
    error: null,
    report: { state: 'off', message: null }
  }
}

/** Adds output to the log, keeping only the newest MAX_LOG characters (cut at a line start). */
export function appendLog(r: LocalChecksRun, text: string) {
  r.log += text
  if (r.log.length > MAX_LOG) {
    const cut = r.log.length - MAX_LOG
    const nl = r.log.indexOf('\n', cut)
    r.log = '…\n' + r.log.slice(nl >= 0 && nl - cut < 2000 ? nl + 1 : cut)
  }
}

export function startCheck(r: LocalChecksRun, i: number, now = Date.now()) {
  const c = r.checks[i]
  c.status = 'running'
  c.startedAt = now
  appendLog(r, `${r.log && !r.log.endsWith('\n') ? '\n' : ''}${r.log ? '\n' : ''}▸ ${c.name}\n$ ${c.run}\n`)
}

/** Ends check `i` with the exit code of its process; a failure skips the checks after it. */
export function endCheck(r: LocalChecksRun, i: number, code: number | null, stopped: boolean, now = Date.now()) {
  const c = r.checks[i]
  c.endedAt = now
  c.exitCode = code
  c.status = stopped ? 'stopped' : code === 0 ? 'success' : 'failure'
  const sec = ((now - (c.startedAt ?? now)) / 1000).toFixed(1)
  appendLog(
    r,
    `${r.log.endsWith('\n') ? '' : '\n'}${c.status === 'success' ? tr('✓ {name} bestanden ({sec} s)', { name: c.name, sec }) : c.status === 'stopped' ? tr('■ {name} abgebrochen', { name: c.name }) : tr('✕ {name} fehlgeschlagen (Code {code}, {sec} s)', { name: c.name, code: code ?? '?', sec })}\n`
  )
}

/** Marks the run as ended; checks that did not run are skipped (or stopped, when the run was stopped). */
export function finishRun(r: LocalChecksRun, now = Date.now(), stoppedRun = false) {
  r.running = false
  r.endedAt = now
  const stopped = stoppedRun || r.checks.some((c) => c.status === 'stopped')
  for (const c of r.checks) if (c.status === 'pending' || c.status === 'running') c.status = stopped ? 'stopped' : 'skipped'
  r.outcome = r.error ? 'error' : stopped ? 'stopped' : r.checks.some((c) => c.status === 'failure') ? 'failure' : 'success'
}

/** Short line on how a run stands, for toasts and the commit status. */
export function checksSummary(r: LocalChecksRun): string {
  const total = r.checks.length
  const passed = r.checks.filter((c) => c.status === 'success').length
  if (r.running) {
    const cur = r.checks.find((c) => c.status === 'running')
    return cur
      ? tr('Lokale Checks laufen: {name} ({n}/{total})', { name: cur.name, n: r.checks.indexOf(cur) + 1, total })
      : tr('Lokale Checks laufen…')
  }
  if (r.outcome === 'success') return total === 1 ? tr('1 lokaler Check bestanden') : tr('{n} lokale Checks bestanden', { n: total })
  if (r.outcome === 'failure') {
    const failed = r.checks.find((c) => c.status === 'failure')
    return tr('{name} fehlgeschlagen ({passed}/{total} bestanden)', { name: failed?.name ?? '?', passed, total })
  }
  if (r.outcome === 'stopped') return tr('Lokale Checks abgebrochen')
  return r.error ? tr('Lokale Checks: {error}', { error: r.error }) : tr('Lokale Checks fehlgeschlagen')
}

/** The commit status for GitHub (Commit Status API: pending, success, failure or error; description ≤ 140 characters). */
export function commitStatus(r: LocalChecksRun): {
  state: 'pending' | 'success' | 'failure' | 'error'
  description: string
  context: string
} {
  const state = r.running ? 'pending' : r.outcome === 'success' ? 'success' : r.outcome === 'failure' ? 'failure' : 'error'
  return { state, description: clip(checksSummary(r).replace(/\s+/g, ' '), 140), context: STATUS_CONTEXT }
}

/** The `gitwerk/local` status among the statuses of a commit (GitHub lists the newest first). */
export function localStatusOf(
  statuses: { context?: string; state?: string; description?: string | null }[]
): { state: 'success' | 'failure' | 'pending' | 'error'; description: string } | null {
  const s = statuses.find((x) => x.context === STATUS_CONTEXT)
  if (!s) return null
  const state = (['success', 'failure', 'pending', 'error'] as const).find((x) => x === s.state) ?? 'error'
  return { state, description: s.description ?? '' }
}
