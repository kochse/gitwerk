import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { LocalCheck, LocalChecksInfo, LocalChecksReport, LocalChecksRun } from '../shared/types'
import {
  appendLog,
  CONFIG_PATH,
  endCheck,
  finishRun,
  newChecksRun,
  parseChecksConfig,
  serializeChecksConfig,
  startCheck,
  suggestFromWorkflows
} from '../shared/localChecks.ts'
import { tr } from '../shared/i18n'

/**
 * Runs the local checks of a repository (`.gitwerk/checks.json`) one after another in a
 * temporary worktree at the checked commit, so the working tree stays as it is.
 * One run per repository; updates go to the window in batches, like the /ship runs.
 */

/** Sends the state of a run to GitHub; called at the start, at the end and after a push. */
export type Reporter = (run: LocalChecksRun) => Promise<LocalChecksReport>

interface Run {
  state: LocalChecksRun
  child: ChildProcess | null
  stopped: boolean
  /** the temporary worktree */
  dir: string | null
  report: Reporter | null
  /** reports go out one after another, so a late "pending" cannot overwrite the result */
  reporting: Promise<void>
}

const runs = new Map<string, Run>()
let listener: (r: LocalChecksRun) => void = () => {}
let sendTimer: ReturnType<typeof setTimeout> | null = null
const dirty = new Set<string>()

export function onLocalChecksUpdate(cb: (r: LocalChecksRun) => void) {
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

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((done, fail) =>
    execFile('git', args, { cwd, env: process.env, maxBuffer: 4 * 1024 * 1024 }, (err, out, errOut) =>
      err ? fail(new Error(String(errOut || err.message).trim())) : done(out)
    )
  )
}

// ---- configuration ------------------------------------------------------------------

async function workflowSuggestion(path: string): Promise<LocalCheck[]> {
  const dir = join(path, '.github', 'workflows')
  let names: string[]
  try {
    names = (await readdir(dir)).filter((n) => /\.ya?ml$/i.test(n))
  } catch {
    return []
  }
  const files = await Promise.all(names.map(async (name) => ({ name, text: await readFile(join(dir, name), 'utf8').catch(() => '') })))
  return suggestFromWorkflows(files)
}

/** The configuration in the working tree, the suggestion from the workflows (without one) and the last run. */
export async function localChecksInfo(path: string): Promise<LocalChecksInfo> {
  let checks: LocalCheck[] | null = null
  let configError: string | null = null
  try {
    const text = await readFile(join(path, CONFIG_PATH), 'utf8')
    try {
      checks = parseChecksConfig(text)
    } catch (e) {
      configError = e instanceof Error ? e.message : String(e)
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') configError = e instanceof Error ? e.message : String(e)
  }
  const run = runs.get(path)
  return { checks, configError, suggestion: checks ? [] : await workflowSuggestion(path), run: run ? structuredClone(run.state) : null }
}

/** Writes `.gitwerk/checks.json` (checked the same way it is read). */
export async function saveLocalChecks(path: string, list: unknown): Promise<LocalChecksInfo> {
  const checks = parseChecksConfig(JSON.stringify({ checks: Array.isArray(list) ? list : null }))
  const file = join(path, CONFIG_PATH)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, serializeChecksConfig(checks))
  return localChecksInfo(path)
}

// ---- running --------------------------------------------------------------------------

function queueReport(path: string, run: Run) {
  const report = run.report
  if (!report) return
  run.reporting = run.reporting.then(async () => {
    const snapshot = structuredClone(run.state)
    try {
      run.state.report = await report(snapshot)
    } catch (e) {
      run.state.report = { state: 'failed', message: e instanceof Error ? e.message : String(e) }
    }
    changed(path, true)
  })
}

/** Kills the shell of a check together with everything it started (npm, node, …). */
function kill(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else process.kill(-child.pid, signal)
  } catch {
    child.kill(signal)
  }
}

/** Runs one command in the worktree; resolves with its exit code (null when it could not start or was killed). */
function runCommand(path: string, run: Run, i: number): Promise<number | null> {
  return new Promise((done) => {
    const check = run.state.checks[i]
    const child = spawn(check.run, {
      cwd: run.dir!,
      shell: true,
      // its own process group, so stopping ends the whole tree of processes
      detached: process.platform !== 'win32',
      env: { ...process.env, GITWERK_CHECK: check.name, GITWERK_SHA: run.state.sha },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    run.child = child
    const out = (chunk: string) => {
      appendLog(run.state, chunk)
      changed(path)
    }
    child.stdout!.setEncoding('utf8')
    child.stderr!.setEncoding('utf8')
    child.stdout!.on('data', out)
    child.stderr!.on('data', out)
    let ended = false
    const end = (code: number | null, err?: Error) => {
      if (ended) return
      ended = true
      run.child = null
      if (err) appendLog(run.state, `${err.message}\n`)
      done(code)
    }
    child.once('error', (e) => end(null, e))
    child.once('close', (code) => end(code))
  })
}

async function removeWorktree(path: string, dir: string | null) {
  if (!dir) return
  await git(path, ['worktree', 'remove', '--force', dir]).catch(() => {})
  await rm(dir, { recursive: true, force: true }).catch(() => {})
  await git(path, ['worktree', 'prune']).catch(() => {})
}

async function execute(path: string, run: Run) {
  const s = run.state
  try {
    appendLog(s, tr('Temporärer Worktree bei {sha} …', { sha: s.sha.slice(0, 8) }) + '\n')
    run.dir = await mkdtemp(join(tmpdir(), 'gitwerk-checks-'))
    await git(path, ['worktree', 'add', '--detach', run.dir, s.sha])
    appendLog(s, `${run.dir}\n`)
    changed(path)
    for (let i = 0; i < s.checks.length && !run.stopped; i++) {
      startCheck(s, i)
      changed(path, true)
      const code = await runCommand(path, run, i)
      endCheck(s, i, code, run.stopped)
      changed(path, true)
      if (s.checks[i].status !== 'success') break
    }
  } catch (e) {
    s.error = e instanceof Error ? e.message : String(e)
    appendLog(s, `${s.error}\n`)
  }
  finishRun(s, Date.now(), run.stopped)
  changed(path, true)
  queueReport(path, run)
  const dir = run.dir
  run.dir = null
  await removeWorktree(path, dir)
}

export async function localChecksStart(opts: {
  path: string
  sha: string
  branch: string | null
  checks: LocalCheck[]
  report?: Reporter
}): Promise<LocalChecksRun> {
  if (runs.get(opts.path)?.state.running) throw new Error(tr('Die lokalen Checks laufen in diesem Repository bereits.'))
  if (!opts.checks.length) throw new Error(tr('Keine lokalen Checks eingerichtet ({file}).', { file: CONFIG_PATH }))
  const run: Run = {
    state: newChecksRun(opts.path, opts.sha, opts.branch, opts.checks),
    child: null,
    stopped: false,
    dir: null,
    report: opts.report ?? null,
    reporting: Promise.resolve()
  }
  runs.set(opts.path, run)
  queueReport(opts.path, run)
  void execute(opts.path, run)
  return structuredClone(run.state)
}

export function localChecksStop(path: string): void {
  const r = runs.get(path)
  if (!r?.state.running) return
  r.stopped = true
  const c = r.child
  if (!c) return
  kill(c, 'SIGTERM')
  setTimeout(() => kill(c, 'SIGKILL'), 4000).unref()
}

/** After a push: a result that waited for its commit to reach GitHub is sent now. */
export function reportWaitingChecks(path: string) {
  const r = runs.get(path)
  if (r?.state.report.state === 'waiting') queueReport(path, r)
}

export const localChecksRunning = () => [...runs.values()].some((r) => r.state.running)

/** Ends every run when Gitwerk quits and removes the temporary worktrees. */
export function stopAllLocalChecks() {
  for (const [path, r] of runs) {
    if (!r.state.running) continue
    r.stopped = true
    if (r.child) kill(r.child, 'SIGKILL')
    if (r.dir) {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', r.dir], { cwd: path, stdio: 'ignore', timeout: 10_000 })
      } catch {
        // best effort; `git worktree prune` cleans up later
      }
    }
  }
}
