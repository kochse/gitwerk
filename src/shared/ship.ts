import type { ShipEntry, ShipState } from './types'
import { tr } from './i18n.ts'

/** Arguments for `claude`: run the /ship skill headless and stream every step as JSON lines. */
export const SHIP_ARGS = ['-p', '/ship', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'auto']

/** Most entries kept per run; older ones drop off the top. */
export const MAX_ENTRIES = 600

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
  if (Array.isArray(content)) return content.map((c) => (c && typeof c === 'object' && 'text' in c ? String((c as { text: unknown }).text) : '')).join('\n')
  return ''
}

/** A new, empty run. */
export function newShip(path: string, branch: string | null, now = Date.now()): ShipState {
  return {
    path,
    branch,
    running: true,
    startedAt: now,
    endedAt: null,
    status: tr('Claude Code startet…'),
    entries: [{ kind: 'start', text: tr('/ship gestartet auf {branch}', { branch: branch ?? 'HEAD' }), time: now }],
    prUrl: null,
    outcome: null,
    costUsd: null,
    sessionId: null,
  }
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
  if (typeof msg.session_id === 'string' && !s.sessionId) s.sessionId = msg.session_id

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
      addEntry(s, { kind: ok ? 'result' : 'error', text: text || (ok ? tr('/ship abgeschlossen.') : tr('/ship ist mit einem Fehler beendet.')) }, now)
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
  if (stopped) {
    s.outcome = 'stopped'
    addEntry(s, { kind: 'error', text: tr('/ship wurde abgebrochen.') }, now)
  } else if (!s.outcome) {
    s.outcome = code === 0 ? 'success' : 'error'
    const tail = stderr.trim().split('\n').slice(-12).join('\n')
    addEntry(s, code === 0 ? { kind: 'result', text: tr('/ship abgeschlossen.') } : { kind: 'error', text: tr('Claude Code wurde mit Code {code} beendet.', { code: code ?? '?' }), detail: tail || undefined }, now)
  }
}
