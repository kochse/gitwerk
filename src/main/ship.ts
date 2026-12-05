import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ShipCommand, ShipState } from '../shared/types'
import { applyShipLine, commandLabel, finishShip, loadedShip, newShip, resumeShip, savedShip, shipArgs } from '../shared/ship.ts'
import { tr } from '../shared/i18n'

/**
 * Runs Claude Code (`claude -p "/ship"`, `/steward` or a CI fix prompt) in a repository folder
 * and reports every step. One run per repository; runs keep going while another tab is shown.
 * The last run of each repository is saved in the settings folder and shown again after a restart.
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
let storeDir: string | null = null
const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()
/** set while Gitwerk quits: the runs were saved as running and must stay that way */
let quitting = false

/** Where the last run of each repository is kept (`<userData>/ship`). */
export function setShipStore(dir: string) {
  storeDir = dir
}

const fileOf = (path: string) => join(storeDir!, `${createHash('sha256').update(path).digest('hex').slice(0, 24)}.json`)

function save(path: string, now = false) {
  if (!storeDir || quitting) return
  const run = runs.get(path)
  if (!run) return
  clearTimeout(saveTimers.get(path))
  saveTimers.delete(path)
  const write = () => {
    saveTimers.delete(path)
    const dir = storeDir!
    mkdir(dir, { recursive: true })
      .then(() => writeFile(fileOf(path), JSON.stringify(savedShip(run.state))))
      .catch(() => {})
  }
  if (now) write()
  else saveTimers.set(path, setTimeout(write, 2000))
}

/** Where updates go (the window); calls are batched a little so a busy run does not flood IPC. */
export function onShipUpdate(cb: (s: ShipState) => void) {
  listener = cb
}

function changed(path: string, now = false) {
  dirty.add(path)
  save(path, now)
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

/** The run of a repository: the one in memory, else the one saved on disk. */
async function runOf(path: string): Promise<Run | null> {
  const have = runs.get(path)
  if (have || !storeDir) return have ?? null
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(fileOf(path), 'utf8'))
  } catch {
    return null
  }
  const state = loadedShip(raw, path)
  if (!state || runs.has(path)) return runs.get(path) ?? null
  const run: Run = { state, child: null, stopped: false }
  runs.set(path, run)
  // a run that was cut off by quitting is now final
  if (state.interrupted) save(path, true)
  return run
}

export async function shipState(path: string): Promise<ShipState | null> {
  const r = await runOf(path)
  return r ? structuredClone(r.state) : null
}

/** Starts the `claude` process for a run and feeds its output into the run's state. */
function spawnRun(path: string, run: Run, args: string[]) {
  run.stopped = false
  // Windows: claude is installed as a .cmd shim that needs a shell
  const child = spawn('claude', args, {
    cwd: path,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32'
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
      const session = run.state.sessionId
      // the session id is what makes a run continuable: save it right away
      if (line && applyShipLine(run.state, line)) changed(path, run.state.sessionId !== session)
      else if (run.state.sessionId !== session) save(path, true)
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
    const missing =
      (err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' ||
      (process.platform === 'win32' && code === 1 && /not recognized/i.test(stderr))
    if (missing) {
      run.state.outcome = 'error'
      run.state.entries.push({
        kind: 'error',
        text: tr(
          'Claude Code (claude) wurde nicht gefunden. Installiere es von https://claude.com/claude-code und melde dich einmal im Terminal mit „claude“ an.'
        ),
        time: Date.now()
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
}

const alreadyRunning = (r: Run | null | undefined) => {
  if (r?.state.running) throw new Error(tr('{cmd} läuft in diesem Repository bereits.', { cmd: commandLabel(r.state.command) }))
}

export async function shipStart(path: string, branch: string | null, command: ShipCommand = 'ship'): Promise<ShipState> {
  alreadyRunning(await runOf(path))
  const run: Run = { state: newShip(path, branch, command), child: null, stopped: false }
  runs.set(path, run)
  spawnRun(path, run, shipArgs(command, branch))
  save(path, true)
  return structuredClone(run.state)
}

/** Continues the last run in its Claude Code session (`claude -p … --resume <id>`). */
export async function shipResume(path: string, message?: string): Promise<ShipState> {
  const run = await runOf(path)
  alreadyRunning(run)
  const sessionId = run?.state.sessionId
  if (!run || !sessionId) throw new Error(tr('Dieser Lauf lässt sich nicht fortsetzen: Claude Code hat keine Sitzung gemeldet.'))
  const msg = typeof message === 'string' ? message.slice(0, 4000) : undefined
  resumeShip(run.state, msg)
  spawnRun(path, run, shipArgs(run.state.command, run.state.branch, { sessionId, message: msg }))
  changed(path, true)
  return structuredClone(run.state)
}

/** Session id of the last run, for `claude --resume` in a terminal. */
export async function shipSessionId(path: string): Promise<string> {
  const run = await runOf(path)
  alreadyRunning(run)
  if (!run?.state.sessionId) throw new Error(tr('Dieser Lauf lässt sich nicht fortsetzen: Claude Code hat keine Sitzung gemeldet.'))
  return run.state.sessionId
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

/**
 * Ends every run when Gitwerk quits. Running runs are saved as they are, so after a
 * restart they show up as stopped by the quit (and can be continued).
 */
export function stopAllShips(): void {
  if (storeDir) {
    for (const [p, r] of runs) {
      if (!r.state.running) continue
      try {
        mkdirSync(storeDir, { recursive: true })
        writeFileSync(fileOf(p), JSON.stringify(savedShip(r.state)))
      } catch {
        // best effort
      }
    }
  }
  quitting = true
  for (const t of saveTimers.values()) clearTimeout(t)
  saveTimers.clear()
  for (const [p, r] of runs) if (r.child) shipStop(p)
}

export const shipRunning = () => [...runs.values()].some((r) => r.state.running)
