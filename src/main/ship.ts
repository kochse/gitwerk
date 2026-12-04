import { spawn, type ChildProcess } from 'node:child_process'
import type { ShipState } from '../shared/types'
import { applyShipLine, finishShip, newShip, SHIP_ARGS } from '../shared/ship.ts'
import { tr } from '../shared/i18n'

/**
 * Runs Claude Code's /ship skill (`claude -p "/ship"`) in a repository folder and
 * reports every step. One run per repository; runs keep going while another tab is shown.
 */

interface Run {
  state: ShipState
  child: ChildProcess | null
  stopped: boolean
}

const runs = new Map<string, Run>()
let sendTimer: ReturnType<typeof setTimeout> | null = null
const dirty = new Set<string>()
let listener: (s: ShipState) => void = () => {}

/** Where updates go (the window); calls are batched a little so a busy run does not flood IPC. */
export function onShipUpdate(cb: (s: ShipState) => void) {
  listener = cb
}

function changed(path: string, now = false) {
  dirty.add(path)
  if (now) return flush()
  sendTimer ??= setTimeout(flush, 150)
}

function flush() {
  if (sendTimer) clearTimeout(sendTimer)
  sendTimer = null
  for (const p of dirty) {
    const r = runs.get(p)
    if (r) listener(structuredClone(r.state))
  }
  dirty.clear()
}

export function shipState(path: string): ShipState | null {
  const r = runs.get(path)
  return r ? structuredClone(r.state) : null
}

export function shipStart(path: string, branch: string | null): ShipState {
  if (runs.get(path)?.state.running) throw new Error(tr('/ship läuft in diesem Repository bereits.'))
  const run: Run = { state: newShip(path, branch), child: null, stopped: false }
  runs.set(path, run)

  // Windows: claude is installed as a .cmd shim that needs a shell
  const child = spawn('claude', SHIP_ARGS, {
    cwd: path,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  })
  run.child = child

  let buf = ''
  let stderr = ''
  child.stdout!.setEncoding('utf8')
  child.stdout!.on('data', (chunk: string) => {
    buf += chunk
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line && applyShipLine(run.state, line)) changed(path)
    }
  })
  child.stderr!.setEncoding('utf8')
  child.stderr!.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-8000)
  })

  let ended = false
  const end = (code: number | null, err?: Error) => {
    if (ended) return
    ended = true
    if (buf.trim()) applyShipLine(run.state, buf.trim())
    const missing = (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' || (process.platform === 'win32' && code === 1 && /not recognized/i.test(stderr))
    if (missing) {
      run.state.outcome = 'error'
      run.state.entries.push({
        kind: 'error',
        text: tr('Claude Code (claude) wurde nicht gefunden. Installiere es von https://claude.com/claude-code und melde dich einmal im Terminal mit „claude“ an.'),
        time: Date.now(),
      })
    } else if (err) {
      run.state.outcome = 'error'
      run.state.entries.push({ kind: 'error', text: err.message, time: Date.now() })
    }
    finishShip(run.state, code, run.stopped, stderr)
    run.child = null
    changed(path, true)
  }
  child.once('error', (e) => end(null, e))
  child.once('close', (code) => end(code))
  return structuredClone(run.state)
}

export function shipStop(path: string): void {
  const r = runs.get(path)
  if (!r?.child) return
  r.stopped = true
  r.child.kill('SIGTERM')
  const c = r.child
  // give Claude Code a moment to clean up, then make sure it is gone
  setTimeout(() => c.exitCode === null && c.signalCode === null && c.kill('SIGKILL'), 4000).unref()
}

/** Ends every run, e.g. when Gitwerk quits. */
export function stopAllShips(): void {
  for (const [p, r] of runs) if (r.child) shipStop(p)
}

export const shipRunning = () => [...runs.values()].some((r) => r.state.running)
