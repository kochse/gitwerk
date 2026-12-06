import type { ShipCommand, ShipEntry, ShipState } from './types'
import { tr } from './i18n.ts'

/** Flags for every headless run: stream each step as JSON lines, auto mode for permissions. */
export const STREAM_ARGS = ['--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto']

/** Arguments for `claude`: run the /ship skill headless and stream every step as JSON lines. */
export const SHIP_ARGS = ['-p', '/ship', ...STREAM_ARGS]

export const SHIP_COMMANDS: ShipCommand[] = ['ship', 'steward', 'fixci', 'resolve']

/** Prompt for "fix CI": repair the failed check of the current branch, commit and push. */
export function fixCiPrompt(branch: string): string {
  return [
    `A CI check of the current branch "${branch}" failed.`,
    'Find the failed check(s) of its pull request or latest pushed commit with `gh` (e.g. `gh pr checks`, `gh run view --log-failed`), read the logs and find the cause.',
    'Fix it, run the relevant tests or build locally, then commit the fix and push it to the branch.',
    'Do not merge, do not force-push and do not change unrelated code. Finish with a short summary of what failed and what you changed.'
  ].join(' ')
}

/**
 * Asks Claude Code to resolve every conflicted file of the merge/rebase/cherry-pick in
 * progress. The result stays unstaged, so each file is reviewed in Gitwerk before it is
 * marked as resolved; the operation itself is left to the user.
 */
export const RESOLVE_PROMPT = [
  'A git merge, rebase, cherry-pick or revert is in progress in this repository and has conflicts.',
  'List the conflicted files with `git diff --name-only --diff-filter=U` and resolve every conflict in them:',
  'understand what each side changed (look at `git log` of both sides and the merge base if it helps) and write a version that keeps the intent of both.',
  'Remove all conflict markers. Do NOT run `git add`, `git rm`, `git commit`, `git checkout`, `git restore` or `git stash`, do not continue or abort the operation and do not push:',
  'the user reviews every file and marks it as resolved. Do not change files without conflicts.',
  'Finish with a short summary: one line per file saying how you resolved it.'
].join(' ')

/** The prompt sent when a run is continued without a message. */
export const RESUME_PROMPT = 'Continue where you left off.'

/** Session ids are passed to a terminal: only allow what Claude Code produces. */
export const validSessionId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,100}$/.test(id)

/** Arguments for `claude` to start a command, or to continue session `resume` with a message. */
export function shipArgs(command: ShipCommand, branch: string | null, resume?: { sessionId: string; message?: string }): string[] {
  if (resume) return ['-p', resume.message?.trim() || RESUME_PROMPT, '--resume', resume.sessionId, ...STREAM_ARGS]
  if (command === 'steward') return ['-p', '/steward', ...STREAM_ARGS]
  if (command === 'fixci') return ['-p', fixCiPrompt(branch ?? 'HEAD'), ...STREAM_ARGS]
  if (command === 'resolve') return ['-p', RESOLVE_PROMPT, ...STREAM_ARGS]
  return SHIP_ARGS
}

/** Name of a command as shown in the UI. */
export function commandLabel(c: ShipCommand | undefined): string {
  return c === 'steward' ? '/steward' : c === 'fixci' ? tr('CI reparieren') : c === 'resolve' ? tr('Konflikte lösen') : '/ship'
}

/** Most entries kept per run; older ones drop off the top. */
export const MAX_ENTRIES = 600
/** Most entries kept in the saved copy of a run. */
export const MAX_SAVED_ENTRIES = 300

const PR_URL = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Short, readable description of a tool call (Bash command, file path, …). */
export function describeTool(name: string, input: unknown): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (k: string) => (typeof i[k] === 'string' ? (i[k] as string) : '')
  if (name === 'Bash') return `$ ${clip(oneLine(str('command')), 240)}`
  const file = str('file_path') || str('path') || str('notebook_path')
  if (file) return `${name} ${file}`
  if (str('pattern')) return `${name} ${clip(str('pattern'), 120)}`
  if (str('description')) return `${name}: ${clip(oneLine(str('description')), 160)}`
  if (str('url')) return `${name} ${str('url')}`
  return name
}

/** Text of a tool result (string or list of content blocks). */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content))
    return content.map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text: unknown }).text) : '')).join('\n')
  return ''
}

/** A new, empty run. */
export function newShip(path: string, branch: string | null, command: ShipCommand = 'ship', now = Date.now()): ShipState {
  return {
    path,
    branch,
    command,
    running: true,
    startedAt: now,
    endedAt: null,
    status: tr('Claude Code startet…'),
    entries: [
      { kind: 'start', text: tr('{cmd} gestartet auf {branch}', { cmd: commandLabel(command), branch: branch ?? 'HEAD' }), time: now }
    ],
    prUrl: null,
    outcome: null,
    costUsd: null,
    sessionId: null
  }
}

/** Marks an ended run as running again, continued in the same Claude Code session. */
export function resumeShip(s: ShipState, message: string | undefined, now = Date.now()) {
  s.running = true
  s.startedAt = now
  s.endedAt = null
  s.outcome = null
  s.interrupted = false
  s.status = tr('Claude Code startet…')
  const msg = message?.trim()
  addEntry(s, { kind: 'start', text: msg ? tr('Fortgesetzt: {message}', { message: clip(oneLine(msg), 300) }) : tr('Fortgesetzt') }, now)
}

/** The copy of a run written to disk: fewer entries, shorter details. */
export function savedShip(s: ShipState): ShipState {
  const entries = s.entries
    .slice(-MAX_SAVED_ENTRIES)
    .map((e) => (e.detail && e.detail.length > 600 ? { ...e, detail: clip(e.detail, 600) } : e))
  return { ...s, entries }
}

/**
 * A run read back from disk, or null if the file is not one. A run that was still going
 * when Gitwerk quit is shown as stopped by the quit.
 */
export function loadedShip(raw: unknown, path: string, now = Date.now()): ShipState | null {
  const s = raw as ShipState | null
  if (!s || typeof s !== 'object' || s.path !== path || !Array.isArray(s.entries) || typeof s.startedAt !== 'number') return null
  const out: ShipState = {
    ...s,
    command: SHIP_COMMANDS.includes(s.command) ? s.command : 'ship',
    sessionId: validSessionId(s.sessionId) ? s.sessionId : null
  }
  if (out.running) {
    out.running = false
    out.interrupted = true
    out.outcome = 'stopped'
    out.status = null
    out.endedAt = now
    addEntry(out, { kind: 'error', text: tr('Abgebrochen, weil Gitwerk beendet wurde.') }, now)
  }
  return out
}

/** Short line for a compact status: what Claude does now, or how the run ended. */
export function shipSummary(s: ShipState): string {
  if (s.running) return s.status ?? tr('Claude arbeitet…')
  const last = [...s.entries].reverse().find((e) => e.kind === 'result' || e.kind === 'error' || e.kind === 'text')
  return last ? clip(oneLine(last.text), 200) : ''
}

/** Whether a run belongs to the pull request with this head branch and number. */
export function shipForPull(s: ShipState | null, branch: string, number: number): boolean {
  if (!s) return false
  if (s.prUrl) return s.prUrl.endsWith(`/pull/${number}`)
  return s.branch === branch
}

export function addEntry(s: ShipState, e: Omit<ShipEntry, 'time'>, now = Date.now()) {
  s.entries.push({ ...e, time: now })
  if (s.entries.length > MAX_ENTRIES) s.entries.splice(0, s.entries.length - MAX_ENTRIES)
}

function notePr(s: ShipState, text: string) {
  const m = PR_URL.exec(text)
  if (m) s.prUrl = m[0]
}

/**
 * Applies one line of `claude --output-format stream-json` to the run.
 * Unknown or unparsable lines are ignored; returns whether anything changed.
 */
export function applyShipLine(s: ShipState, line: string, now = Date.now()): boolean {
  let msg: Record<string, any>
  try {
    msg = JSON.parse(line)
  } catch {
    return false
  }
  if (!msg || typeof msg !== 'object') return false
  // a continued session can get a new id: the one in the init line wins
  if (validSessionId(msg.session_id) && (!s.sessionId || (msg.type === 'system' && msg.subtype === 'init'))) s.sessionId = msg.session_id

  switch (msg.type) {
    case 'system': {
      if (msg.subtype === 'init') {
        s.status = tr('Claude arbeitet…')
        return true
      }
      const detail = msg.subtype === 'task_summary' ? msg.detail : msg.subtype === 'post_turn_summary' ? msg.status_detail : null
      if (typeof detail === 'string' && detail.trim()) {
        s.status = clip(oneLine(detail), 200)
        return true
      }
      return false
    }
    case 'assistant': {
      let changed = false
      for (const block of msg.message?.content ?? []) {
        if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          addEntry(s, { kind: 'text', text: block.text.trim() }, now)
          notePr(s, block.text)
          changed = true
        } else if (block?.type === 'tool_use') {
          addEntry(s, { kind: 'tool', text: describeTool(String(block.name ?? ''), block.input) }, now)
          changed = true
        }
      }
      return changed
    }
    case 'user': {
      let changed = false
      for (const block of msg.message?.content ?? []) {
        if (block?.type !== 'tool_result') continue
        const text = resultText(block.content)
        notePr(s, text)
        if (block.is_error) {
          addEntry(s, { kind: 'error', text: tr('Werkzeug fehlgeschlagen'), detail: clip(text.trim(), 1500) }, now)
          changed = true
        }
      }
      return changed
    }
    case 'result': {
      const ok = msg.subtype === 'success' && !msg.is_error
      if (typeof msg.total_cost_usd === 'number') s.costUsd = msg.total_cost_usd
      const text = typeof msg.result === 'string' ? msg.result.trim() : ''
      if (text) notePr(s, text)
      const cmd = commandLabel(s.command)
      addEntry(
        s,
        {
          kind: ok ? 'result' : 'error',
          text: text || (ok ? tr('{cmd} abgeschlossen.', { cmd }) : tr('{cmd} ist mit einem Fehler beendet.', { cmd }))
        },
        now
      )
      s.outcome = ok ? 'success' : 'error'
      return true
    }
    default:
      return false
  }
}

/** Marks the run as ended after the process exited. */
export function finishShip(s: ShipState, code: number | null, stopped: boolean, stderr: string, now = Date.now()) {
  s.running = false
  s.endedAt = now
  s.status = null
  const cmd = commandLabel(s.command)
  if (stopped) {
    s.outcome = 'stopped'
    addEntry(s, { kind: 'error', text: tr('{cmd} wurde abgebrochen.', { cmd }) }, now)
  } else if (!s.outcome) {
    s.outcome = code === 0 ? 'success' : 'error'
    const tail = stderr.trim().split('\n').slice(-12).join('\n')
    addEntry(
      s,
      code === 0
        ? { kind: 'result', text: tr('{cmd} abgeschlossen.', { cmd }) }
        : { kind: 'error', text: tr('Claude Code wurde mit Code {code} beendet.', { code: code ?? '?' }), detail: tail || undefined },
      now
    )
  }
}
