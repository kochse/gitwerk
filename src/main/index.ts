import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import {
  globalIdentity,
  Repo,
  repoSummary,
  rerereGlobal,
  setGlobalIdentity,
  setRerereGlobal,
  setSigningConfig,
  signingConfig,
  type RemoteOpts,
  type Snap
} from './git'
import {
  diagnoseCi,
  explain,
  explainGitError,
  generateCommitMessage,
  getStoredKey,
  proposeSplit,
  resolveConflict,
  resolveConflictBlock,
  review,
  setStoredKey,
  summarize
} from './ai'
import { SnapshotStore } from './snapshots'
import { cleanTools, DEFAULT_TOOLS, openInEditor, openTerminal, showInFolder, widenPath } from './tools'
import * as github from './github'
import { onShipUpdate, setShipStore, shipResume, shipRunning, shipSessionId, shipStart, shipState, shipStop, stopAllShips } from './ship'
import { SHIP_COMMANDS } from '../shared/ship.ts'
import {
  localChecksInfo,
  localChecksStart,
  localChecksStop,
  onLocalChecksUpdate,
  reportWaitingChecks,
  saveLocalChecks,
  stopAllLocalChecks,
  type Reporter
} from './localChecks'
import { commitStatus, STATUS_CONTEXT } from '../shared/localChecks.ts'
import { markSeen, newsText, SeenStore, whatsNew } from './whatsnew'
import { removeBlocker } from '../shared/worktrees.ts'
import { CHANNEL, type GitMethod, type ThemeMode } from '../shared/rpc'
import { buildHunkPatch, itemIds, parsePatch, type FilePatch } from '../shared/patch'
import { explainError } from '../shared/errors'
import { conventionPrompt } from '../shared/convention'
import { setLocale, tr } from '../shared/i18n'
import type {
  AppSettings,
  DiffOptions,
  DiffSource,
  ExplainSpec,
  Language,
  NewPullRequest,
  PickaxeMode,
  PullMode,
  SigningConfig,
  ToolSettings,
  FileChange,
  GitHubInfo,
  MergeMode,
  PatchMode,
  RebaseStep,
  ConflictPreviewOp,
  RemoteProgress,
  RepoConfig,
  ResetMode,
  Result,
  SplitCommit,
  SummarySpec,
  Tabs,
  WorktreeStatus,
  UpdateChannel,
  UpdateCheck
} from '../shared/types'

let win: BrowserWindow | null = null
let repo: Repo | null = null
let watcher: FSWatcher | null = null
let changeTimer: ReturnType<typeof setTimeout> | null = null

// Tests can point the app at a separate settings folder.
if (process.env.GITWERK_USER_DATA) app.setPath('userData', process.env.GITWERK_USER_DATA)
const dataDir = app.getPath('userData')
const recentFile = join(dataDir, 'recent.json')
const snapshotsDir = join(dataDir, 'snapshots')
const snapshotStore = (r: Repo) => new SnapshotStore(snapshotsDir, r.info.path)
async function autoSnapshot(r: Repo, action: string) {
  try {
    const data = await r.captureSnapshotData()
    if (data.head) await snapshotStore(r).record({ action, ...data })
  } catch {
    // snapshots are best-effort safety nets and must never block the main action
  }
}
const settingsFile = join(dataDir, 'settings.json')
setShipStore(join(dataDir, 'ship'))
const tabsFile = join(dataDir, 'tabs.json')
const seenStore = new SeenStore(join(dataDir, 'seen.json'))
/** Started for a test with GITWERK_OPEN: leave the user's recent list and tabs alone. */
const ephemeral = !!process.env.GITWERK_OPEN

// ---- persisted state -------------------------------------------------------

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(dataDir, { recursive: true })
  await writeFile(file, JSON.stringify(value))
}

const loadRecent = () => readJson<string[]>(recentFile, [])

async function addRecent(path: string): Promise<void> {
  if (ephemeral) return
  const list = [path, ...(await loadRecent()).filter((p) => p !== path)].slice(0, 10)
  await writeJson(recentFile, list)
}

// App-wide text size as webview page zoom (1 = 100 %)
const ZOOM_MIN = 0.6
const ZOOM_MAX = 2.4
let zoom = 1
let tools: ToolSettings = DEFAULT_TOOLS
let language: Language = 'de'
let updateChannel: UpdateChannel = 'stable'

const saveSettings = () => writeJson(settingsFile, { zoom, tools, language, updateChannel }).catch(() => {})

function setZoom(value: number) {
  zoom = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value)) * 10) / 10
  win?.webContents.setZoomFactor(zoom)
  saveSettings()
}

// ---- helpers ---------------------------------------------------------------

function failure(e: unknown): Result<never> {
  const { message, code, detail } = explainError(e instanceof Error ? e.message : String(e))
  return { ok: false, error: message, ...(code ? { code } : {}), ...(detail ? { detail } : {}) }
}

/** Rejects user input that git would read as an option. */
function arg(value: string, what: string): string {
  const v = String(value ?? '').trim()
  if (!v || v.startsWith('-')) throw new Error(tr('Ungültiger {what}: "{value}"', { what, value }))
  return v
}

function needRepo(): Repo {
  if (!repo) throw new Error(tr('Kein Repository geöffnet.'))
  return repo
}

async function chooseFolder(): Promise<string | null> {
  const opts: Electron.OpenDialogOptions = { defaultPath: app.getPath('home'), properties: ['openDirectory', 'createDirectory'] }
  const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return !canceled && filePaths[0] ? filePaths[0] : null
}

function notifyChanged() {
  if (changeTimer) clearTimeout(changeTimer)
  changeTimer = setTimeout(() => win?.webContents.send(CHANNEL.changed), 250)
}

// ---- undo ------------------------------------------------------------------------

interface UndoEntry {
  label: string
  /** HEAD right after the action; undo is refused if it moved since. */
  after: Snap
  run: (r: Repo) => Promise<void>
}
type UndoFn = UndoEntry['run']

let undoStack: UndoEntry[] = []

// ---- tabs: every open repository keeps its own undo history --------------------

interface Session {
  repo: Repo
  undo: UndoEntry[]
}
/** Open repositories by path, in tab order. */
const sessions = new Map<string, Session>()

function tabs(): Tabs {
  return { tabs: [...sessions.values()].map((s) => s.repo.info), active: repo?.info.path ?? null }
}

function saveTabs() {
  if (!ephemeral) writeJson(tabsFile, { open: [...sessions.keys()], active: repo?.info.path ?? null }).catch(() => {})
}

/** If a command stopped on conflicts, explain the next step instead of git's output. */
async function conflictError(r: Repo, e: unknown): Promise<unknown> {
  const op = await r.operation().catch(() => null)
  if (!op) return e
  return new Error(tr('Konflikte gefunden. Löse sie in der Liste „Konflikte“ und klicke dann „Fortsetzen“ – oder brich ab.'))
}

/** Runs an action that returns how to undo it, and remembers that. */
async function record(label: string, act: (r: Repo, before: Snap) => Promise<UndoFn | null>): Promise<null> {
  const r = needRepo()
  const before = await r.snap()
  await autoSnapshot(r, label)
  let undo: UndoFn | null
  try {
    undo = await act(r, before)
  } catch (e) {
    throw await conflictError(r, e)
  }
  if (undo) {
    undoStack.push({ label, after: await r.snap(), run: undo })
    if (undoStack.length > 50) undoStack.shift()
  }
  return null
}

/** Undo for actions that moved the current branch: move it back to where it was. */
async function moveBack(r: Repo, before: Snap): Promise<UndoFn | null> {
  const now = await r.snap()
  if (!before.head || now.head === before.head) return null
  const old = before.head
  return (r) => r.reset(old, 'keep')
}

async function undo(): Promise<string> {
  const r = needRepo()
  const e = undoStack.at(-1)
  if (!e) throw new Error(tr('Nichts zum Rückgängigmachen.'))
  if (await r.operation()) throw new Error(tr('Erst den laufenden Merge/Rebase abschließen oder abbrechen.'))
  const now = await r.snap()
  if (now.head !== e.after.head || now.branch !== e.after.branch) {
    undoStack = []
    throw new Error(tr('Das Repository wurde seitdem verändert – „Rückgängig“ ist nicht mehr möglich.'))
  }
  await e.run(r)
  undoStack.pop()
  return e.label
}

async function setRepo(next: Repo | null) {
  const prev = repo && sessions.get(repo.info.path)
  if (prev) prev.undo = undoStack
  await watcher?.close()
  watcher = null
  repo = next
  if (next && !sessions.has(next.info.path)) sessions.set(next.info.path, { repo: next, undo: [] })
  undoStack = next ? sessions.get(next.info.path)!.undo : []
  splitPlan = null
  saveTabs()
  if (!repo) {
    win?.setTitle('Gitwerk')
    return
  }
  win?.setTitle(`${repo.info.name} — Gitwerk`)
  await addRecent(repo.info.path)
  const root = repo.info.path
  const gitDir = join(root, '.git') + sep
  watcher = watch(root, {
    ignoreInitial: true,
    ignored: (p: string) => {
      if (p.includes(`${sep}node_modules${sep}`) || p.endsWith(`${sep}node_modules`)) return true
      if (!p.startsWith(gitDir)) return false
      // Inside .git only refs, HEAD and the index matter for the UI.
      const rel = p.slice(gitDir.length)
      return rel.startsWith('objects') || rel.startsWith('logs') || rel.startsWith('hooks') || rel.endsWith('.lock')
    }
  })
  watcher.on('all', notifyChanged)
  watcher.on('error', () => {})
}

async function openPath(path: string) {
  const opened = await Repo.open(path)
  // an open tab keeps its Repo (and undo history)
  const r = sessions.get(opened.info.path)?.repo ?? opened
  if (r !== repo) await setRepo(r)
  return r.info
}

async function closeTab(path: string): Promise<Tabs> {
  const keys = [...sessions.keys()]
  const i = keys.indexOf(path)
  if (i === -1) return tabs()
  if (repo?.info.path === path) {
    const next = keys[i + 1] ?? keys[i - 1]
    undoStack = []
    sessions.delete(path)
    await setRepo(next ? sessions.get(next)!.repo : null)
  } else sessions.delete(path)
  saveTabs()
  return tabs()
}

// ---- network commands: progress in the window, one at a time, can be cancelled ----

let remoteAbort: AbortController | null = null

async function remote<T>(label: string, quiet: boolean, fn: (o: RemoteOpts) => Promise<T>): Promise<T> {
  if (remoteAbort) throw new Error(tr('Es läuft bereits eine Netzwerkaktion.'))
  const ac = new AbortController()
  remoteAbort = ac
  const send = (p: RemoteProgress) => !quiet && win?.webContents.send(CHANNEL.progress, p)
  send({ label, stage: '', percent: null })
  try {
    return await fn({ signal: ac.signal, onProgress: quiet ? undefined : (stage, percent) => send({ label, stage, percent }) })
  } catch (e) {
    if (ac.signal.aborted) throw new Error(tr('{label} abgebrochen.', { label }))
    throw e
  } finally {
    remoteAbort = null
    send(null)
  }
}

// ---- splitting the working tree into commits (AI) --------------------------------

/** The changes the last proposal was made for; applying checks they are unchanged. */
let splitPlan: { diff: string; untracked: string[]; files: FilePatch[] } | null = null

async function splitFiles(r: Repo) {
  const { diff, untracked } = await r.workingChanges()
  const files = parsePatch(diff)
  const tracked = new Set(files.map((f) => f.path))
  for (const path of untracked) if (!tracked.has(path)) files.push({ path, header: [], hunks: [], whole: true, kind: 'neu' })
  return { diff, untracked, files }
}

async function applySplit(commits: SplitCommit[]) {
  const r = needRepo()
  if (!splitPlan) throw new Error(tr('Kein Vorschlag vorhanden.'))
  const now = await splitFiles(r)
  if (now.diff !== splitPlan.diff || now.untracked.join('\0') !== splitPlan.untracked.join('\0'))
    throw new Error(tr('Die Änderungen haben sich seit dem Vorschlag geändert – bitte neu aufteilen lassen.'))
  const ids = new Map(itemIds(now.files).map((i) => [i.id, i]))
  const used = new Set<string>()
  for (const c of commits) {
    if (!String(c.summary ?? '').trim()) throw new Error(tr('Jeder Commit braucht eine Zusammenfassung.'))
    for (const id of c.items) {
      if (!ids.has(id) || used.has(id)) throw new Error(tr('Ungültige Zuordnung: {id}', { id }))
      used.add(id)
    }
  }
  const files = now.files
  splitPlan = null
  return record(commits.length === 1 ? tr('Commit') : tr('{n} Commits', { n: commits.length }), async (r, before) => {
    await r.unstageAll()
    for (const c of commits) {
      const whole: string[] = []
      const pick = new Map<number, Set<number>>()
      for (const id of c.items) {
        const it = ids.get(id)!
        if (it.hunk === null) whole.push(files[it.file].path)
        else (pick.get(it.file) ?? pick.set(it.file, new Set()).get(it.file)!).add(it.hunk)
      }
      if (whole.length) await r.stage(whole)
      const patch = buildHunkPatch(files, pick)
      if (patch) await r.applyPatch(patch, 'stage')
      await r.commit([c.summary.trim(), String(c.body ?? '').trim()].filter(Boolean).join('\n\n'), false)
    }
    const old = before.head
    // undo: back to the old commit, all changes stay in the working tree
    return old ? (r) => r.reset(old, 'mixed') : null
  })
}

// ---- GitHub ------------------------------------------------------------------------

async function githubRepo(r: Repo) {
  const url = await r.remoteUrl()
  return url ? github.parseGitHubRemote(url) : null
}

async function githubInfo(): Promise<GitHubInfo | null> {
  const r = needRepo()
  const gh = await githubRepo(r)
  if (!gh) return null
  const base: GitHubInfo = {
    ...gh,
    url: `https://github.com/${gh.owner}/${gh.repo}`,
    auth: false,
    pulls: [],
    current: null,
    compareUrl: null,
    defaultBranch: null,
    checks: null,
    error: null
  }
  const [{ branch, head }, status, def] = await Promise.all([r.snap(), r.status(), r.defaultBranch()])
  const defName = def?.replace(/^origin\//, '') ?? null
  base.defaultBranch = defName
  if (branch && status.tracking && branch !== defName)
    base.compareUrl = `${base.url}/compare/${defName ? encodeURIComponent(defName) + '...' : ''}${encodeURIComponent(status.tracking.replace(/^[^/]+\//, ''))}?expand=1`
  try {
    const p = await github.pulls(gh.owner, gh.repo)
    base.pulls = p.pulls
    base.auth = p.auth
    base.current = branch ? (p.pulls.find((x) => x.branch === branch) ?? null) : null
    if (base.current) base.compareUrl = null
    if (head && status.tracking) base.checks = await github.checks(gh.owner, gh.repo, head)
  } catch (e) {
    base.error = explainError(e instanceof Error ? e.message : String(e)).message
  }
  return base
}

/** Reports a local checks run to GitHub as the commit status `gitwerk/local`, when it can. */
function checksReporter(r: Repo): Reporter {
  return async (run) => {
    const gh = await githubRepo(r)
    if (!gh) return { state: 'off', message: null }
    if (!(await github.canWrite())) return { state: 'off', message: tr('Kein GitHub-Token: Das Ergebnis wird nicht an GitHub gemeldet.') }
    if (!(await r.onRemote(run.sha)))
      return { state: 'waiting', message: tr('Der Commit ist noch nicht auf GitHub – das Ergebnis wird nach dem Push gemeldet.') }
    const status = commitStatus(run)
    await github.setCommitStatus(gh.owner, gh.repo, run.sha, status)
    return { state: 'sent', message: tr('An GitHub gemeldet: {context} = {state}', { context: STATUS_CONTEXT, state: status.state }) }
  }
}

function openUrl(url: string) {
  // only web pages, and only GitHub, so a crafted link cannot start other programs
  if (!url.startsWith('https://github.com/')) throw new Error(tr('Nur GitHub-Links werden geöffnet.'))
  return shell.openExternal(url)
}

/** Checks a diff source from the window before git sees it. */
function checkSource(src: DiffSource): DiffSource {
  if (!src || typeof src !== 'object') throw new Error(tr('Ungültige Quelle.'))
  const path = arg(src.path, tr('Pfad'))
  if (src.kind === 'commit') return { kind: 'commit', hash: arg(src.hash, tr('Commit')), path }
  if (src.kind === 'range') return { kind: 'range', from: arg(src.from, tr('Commit')), to: arg(src.to, tr('Commit')), path }
  if (src.kind === 'stash') return { kind: 'stash', index: Number(src.index) || 0, path }
  if (src.kind === 'compare') return { kind: 'compare', from: arg(src.from, 'Ref'), to: arg(src.to, 'Ref'), threeDot: !!src.threeDot, path }
  if (src.kind === 'working') return { kind: 'working', path, staged: !!src.staged, untracked: !!src.untracked }
  throw new Error(tr('Ungültige Quelle.'))
}

function commitList(hashes: string[]): string[] {
  if (!Array.isArray(hashes) || hashes.length === 0) throw new Error(tr('Keine Commits angegeben.'))
  return hashes.slice(0, 500).map((h) => arg(h, tr('Commit')))
}

// ---- explanations (AI) ---------------------------------------------------------------

async function pullText(r: Repo, sha: string): Promise<string> {
  const gh = await githubRepo(r)
  if (!gh) return ''
  try {
    const list = await github.commitPulls(gh.owner, gh.repo, sha)
    return list.map((p) => `#${p.number} ${p.title}\n\n${p.body}`).join('\n\n---\n\n')
  } catch {
    return ''
  }
}

async function explainSpec(spec: ExplainSpec) {
  const r = needRepo()
  if (spec?.kind === 'error') {
    const s = await r.status().catch(() => null)
    const state = s
      ? [
          `branch: ${s.detached ? '(detached HEAD)' : s.branch}`,
          s.tracking ? `upstream: ${s.tracking}, ahead ${s.ahead}, behind ${s.behind}` : 'no upstream',
          `staged: ${s.staged.length}, unstaged: ${s.unstaged.length}, conflicts: ${s.conflicted.length}`,
          s.operation ? `in progress: ${s.operation}` : ''
        ]
          .filter(Boolean)
          .join('\n')
      : ''
    return explainGitError({ message: String(spec.message ?? ''), action: String(spec.action ?? ''), state })
  }
  if (spec?.kind === 'commit') {
    const hash = arg(spec.hash, tr('Commit'))
    const [t, pr] = await Promise.all([r.commitText(hash), pullText(r, hash)])
    return explain({ kind: 'commit', context: '', message: `${t.message}\n${t.stat}`, diff: t.diff, pr })
  }
  if (spec?.kind === 'line') {
    const path = arg(spec.path, tr('Pfad'))
    const hash = arg(spec.hash, tr('Commit'))
    const line = Math.max(1, Math.floor(Number(spec.line) || 1))
    const [text, t, pr] = await Promise.all([
      r.fileText(path, spec.rev ? arg(spec.rev, tr('Commit')) : undefined).catch(() => ''),
      r.commitText(hash, path),
      pullText(r, hash)
    ])
    const lines = text.split('\n')
    const from = Math.max(0, line - 16)
    const context = lines
      .slice(from, line + 15)
      .map((l, i) => `${from + i + 1 === line ? '>>' : '  '} ${String(from + i + 1).padStart(4)} ${l}`)
      .join('\n')
    return explain({ kind: 'code', context: `${path}\n${context}`, message: t.message, diff: t.diff, pr })
  }
  throw new Error(tr('Ungültige Anfrage.'))
}

// ---- creating pull requests ------------------------------------------------------------

async function createPullRequest(pr: NewPullRequest) {
  const r = needRepo()
  const gh = await githubRepo(r)
  if (!gh) throw new Error(tr('Kein GitHub-Remote (origin) gefunden.'))
  const title = String(pr?.title ?? '').trim()
  if (!title) throw new Error(tr('Der Pull Request braucht einen Titel.'))
  const base = arg(pr?.base, tr('Ziel-Branch'))
  let s = await r.status()
  if (!s.branch || s.detached) throw new Error(tr('Erst einen Branch auschecken.'))
  if (!s.tracking || s.ahead > 0) {
    // the branch has to be on GitHub first
    await remote(tr('Push'), false, (o) => r.push(o))
    s = await r.status()
  }
  const head = s.tracking ? s.tracking.replace(/^[^/]+\//, '') : s.branch!
  if (head === base) throw new Error(tr('Quell- und Ziel-Branch sind gleich.'))
  return github.createPull(gh.owner, gh.repo, { title, body: String(pr?.body ?? ''), head, base, draft: !!pr?.draft })
}

// ---- worktree overview ---------------------------------------------------------------

async function worktreeStatus(r: Repo): Promise<WorktreeStatus[]> {
  return Promise.all(
    (await r.worktrees()).map(async (w) => {
      const s = await repoSummary(w.path)
      const ship = await shipState(w.path)
      return {
        ...w,
        missing: s.missing,
        changes: s.changes,
        ahead: s.ahead,
        behind: s.behind,
        subject: s.subject,
        date: s.date,
        ship: ship ? { running: ship.running, outcome: ship.outcome, status: ship.status, prUrl: ship.prUrl } : null
      }
    })
  )
}

// ---- RPC handlers ------------------------------------------------------------

type Handler = (...args: any[]) => Promise<unknown>

const handlers: Record<Exclude<GitMethod, 'confirm'>, Handler> = {
  openDialog: async () => {
    const dir = await chooseFolder()
    return dir ? openPath(dir) : null
  },
  shipStart: async (command?: unknown) => {
    const r = needRepo()
    const s = await r.status()
    const c = SHIP_COMMANDS.find((x) => x === command) ?? 'ship'
    if (c === 'resolve') {
      // during a rebase HEAD is detached: that is fine, nothing is committed or pushed
      if (!s.conflicted.length) throw new Error(tr('Es gibt keine Konflikte zu lösen.'))
      return shipStart(r.info.path, s.detached ? null : s.branch, c)
    }
    if (!s.branch || s.detached) throw new Error(tr('Erst einen Branch auschecken.'))
    return shipStart(r.info.path, s.branch, c)
  },
  shipResume: async (message?: unknown) => shipResume(needRepo().info.path, typeof message === 'string' ? message : undefined),
  shipResumeInTerminal: async () => {
    const path = needRepo().info.path
    await openTerminal(tools, path, ['claude', '--resume', await shipSessionId(path)])
    return null
  },
  shipStop: async () => (shipStop(needRepo().info.path), null),
  shipState: async () => (repo ? shipState(repo.info.path) : null),
  localChecksInfo: async () => localChecksInfo(needRepo().info.path),
  saveLocalChecks: async (checks: unknown) => saveLocalChecks(needRepo().info.path, checks),
  localChecksStart: async (rev?: unknown) => {
    const r = needRepo()
    const info = await localChecksInfo(r.info.path)
    if (info.configError) throw new Error(info.configError)
    const ref = typeof rev === 'string' && rev.trim() ? arg(rev, tr('Commit')) : 'HEAD'
    const sha = await r.refSha(`${ref}^{commit}`).catch(() => '')
    if (!sha) throw new Error(tr('Es gibt noch keinen Commit, der geprüft werden kann.'))
    const { branch } = await r.snap()
    return localChecksStart({ path: r.info.path, sha, branch, checks: info.checks ?? [], report: checksReporter(r) })
  },
  localChecksStop: async () => (localChecksStop(needRepo().info.path), null),
  initDialog: async () => {
    const dir = await chooseFolder()
    if (!dir) return null
    const r = await Repo.init(dir)
    await setRepo(r)
    return r.info
  },
  open: (path: string) => openPath(path),
  clone: async (url: string) => {
    const u = arg(url, 'URL')
    const dir = await chooseFolder()
    if (!dir) return null
    const r = await remote(tr('Klonen'), false, (o) => Repo.clone(u, dir, o))
    await setRepo(r)
    return r.info
  },
  recent: () => loadRecent(),
  recentInfo: async () => Promise.all((await loadRecent()).slice(0, 12).map((p) => repoSummary(p))),
  current: async () => repo?.info ?? null,
  close: async () => (await setRepo(null), null),
  tabs: async () => tabs(),
  closeTab: (path: string) => closeTab(String(path)),

  status: async () => ({ ...(await needRepo().status()), undo: undoStack.at(-1)?.label ?? null }),
  log: (o: { all: boolean; limit: number }) => needRepo().log(!!o.all, Math.min(Number(o.limit) || 5000, 20000)),
  searchCode: (query: string, regex: boolean, limit?: number) => {
    const q = String(query ?? '')
    if (!q.trim()) return Promise.resolve([])
    return needRepo().searchCode(q, !!regex, Math.min(Number(limit) || 500, 5000))
  },
  refs: () => needRepo().refs(),
  diff: (src: DiffSource, opts?: boolean | DiffOptions) => needRepo().diff(checkSource(src), opts),
  commitDetails: (hash: string) => needRepo().commitDetails(arg(hash, tr('Commit'))),
  stage: async (paths: string[]) => (await needRepo().stage(paths), null),
  unstage: async (paths: string[]) => (await needRepo().unstage(paths), null),
  discard: async (f: FileChange) => {
    const r = needRepo()
    await autoSnapshot(r, tr('Änderungen verwerfen ({path})', { path: f.path }))
    await r.discard(f)
    return null
  },
  applyPatch: async (patch: string, mode: PatchMode) => {
    if (!['stage', 'unstage', 'discard'].includes(mode)) throw new Error(tr('Ungültiger Modus: {mode}', { mode }))
    await needRepo().applyPatch(String(patch), mode)
    return null
  },
  commit: (msg: string, amend: boolean, sign?: boolean) => {
    if (!String(msg ?? '').trim()) throw new Error(tr('Die Commit-Nachricht ist leer.'))
    return record(amend ? tr('Amend') : tr('Commit'), async (r, before) => {
      await r.commit(msg, !!amend, !!sign)
      const old = before.head
      return old ? (r) => r.reset(old, 'soft') : null
    })
  },
  commitPaths: (paths: string[], msg: string, newBranch?: string) => {
    if (!Array.isArray(paths) || paths.length === 0) throw new Error(tr('Keine Dateien im Bucket ausgewählt.'))
    if (!String(msg ?? '').trim()) throw new Error(tr('Die Commit-Nachricht ist leer.'))
    return record(newBranch ? tr('Bucket als Branch „{name}“', { name: newBranch }) : tr('Bucket-Commit'), async (r, before) => {
      await r.commitPaths(
        paths.map((p) => arg(p, tr('Pfad'))),
        String(msg),
        newBranch ? arg(newBranch, tr('Branch-Name')) : undefined
      )
      const old = before.head
      return newBranch ? null : old ? (r) => r.reset(old, 'soft') : null
    })
  },
  lastMessage: () => needRepo().lastMessage(),

  checkout: (name: string, remote: boolean) =>
    record(tr('Checkout'), async (r, before) => {
      await r.checkout(arg(name, tr('Branch')), !!remote)
      return (r) => r.restore(before)
    }),
  checkoutCommit: (hash: string) =>
    record(tr('Checkout'), async (r, before) => {
      await r.checkoutCommit(arg(hash, tr('Commit')))
      return (r) => r.restore(before)
    }),
  createBranch: (name: string, co: boolean, at?: string) =>
    record(tr('Branch {name} erstellen', { name }), async (r, before) => {
      const n = arg(name, tr('Branch-Name'))
      await r.createBranchAt(n, at ? arg(at, tr('Commit')) : 'HEAD', !!co)
      return async (r) => {
        if (co) await r.restore(before)
        await r.forceDeleteBranch(n)
      }
    }),
  deleteBranch: (name: string) =>
    record(tr('Branch {name} löschen', { name }), async (r) => {
      const n = arg(name, tr('Branch'))
      const sha = await r.refSha(`refs/heads/${n}`)
      await r.deleteBranch(n)
      return (r) => r.createBranchAt(n, sha, false)
    }),
  renameBranch: (from: string, to: string) =>
    record(tr('Umbenennen'), async (r) => {
      const a = arg(from, tr('Branch'))
      const b = arg(to, tr('Branch-Name'))
      await r.renameBranch(a, b)
      return (r) => r.renameBranch(b, a)
    }),
  createTag: (name: string, at: string, message: string) =>
    record(tr('Tag {name} erstellen', { name }), async (r) => {
      const n = arg(name, tr('Tag-Name'))
      await r.createTag(n, arg(at, tr('Commit')), String(message ?? '').trim())
      return (r) => r.deleteTag(n)
    }),
  deleteTag: (name: string) =>
    record(tr('Tag {name} löschen', { name }), async (r) => {
      const n = arg(name, tr('Tag'))
      const sha = await r.refSha(`refs/tags/${n}`)
      await r.deleteTag(n)
      return (r) => r.setRef(`refs/tags/${n}`, sha)
    }),

  merge: (name: string, mode?: MergeMode) => {
    const m: MergeMode = mode === 'no-ff' || mode === 'squash' ? mode : 'default'
    return record(m === 'squash' ? 'Squash-Merge' : tr('Merge'), async (r, before) => {
      await r.merge(arg(name, tr('Branch')), m)
      return m === 'squash' ? null : moveBack(r, before)
    })
  },
  cherryPick: (hash: string) =>
    record(tr('Cherry-Pick'), async (r, before) => (await r.cherryPick(arg(hash, tr('Commit'))), moveBack(r, before))),
  revert: (hash: string) => record(tr('Revert'), async (r, before) => (await r.revert(arg(hash, tr('Commit'))), moveBack(r, before))),
  rebase: (onto: string) => record(tr('Rebase'), async (r, before) => (await r.rebase(arg(onto, tr('Branch'))), moveBack(r, before))),
  reset: (hash: string, mode: ResetMode) =>
    record(tr('Reset ({mode})', { mode }), async (r, before) => {
      if (!['soft', 'mixed', 'hard'].includes(mode)) throw new Error(tr('Ungültiger Modus: {mode}', { mode }))
      await r.reset(arg(hash, tr('Commit')), mode)
      const old = before.head
      // After a hard reset the discarded changes are gone; --keep refuses to overwrite new ones.
      return old ? (r) => r.reset(old, mode === 'hard' ? 'keep' : mode) : null
    }),
  // Drag & drop: these may switch branches first, so undo moves the branch back and then
  // returns to the branch that was checked out before.
  mergeInto: (source: string, target: string, mode?: MergeMode) => {
    const m: MergeMode = mode === 'no-ff' || mode === 'squash' ? mode : 'default'
    return record(m === 'squash' ? 'Squash-Merge' : tr('Merge'), async (r, before) => {
      const t = arg(target, tr('Branch'))
      const old = await r.refSha(`refs/heads/${t}`)
      await r.mergeInto(arg(source, tr('Branch')), t, m)
      if (m === 'squash') return null
      return async (r) => {
        await r.reset(old, 'keep')
        await r.restore(before)
      }
    })
  },
  reflog: () => needRepo().reflog(),
  cherryPickTo: (hash: string, target: string) =>
    record(tr('Cherry-Pick'), async (r, before) => {
      const t = arg(target, tr('Branch'))
      const old = await r.refSha(`refs/heads/${t}`)
      await r.cherryPickTo(arg(hash, tr('Commit')), t)
      return async (r) => {
        await r.reset(old, 'keep')
        await r.restore(before)
      }
    }),
  rebaseOnto: (branch: string, onto: string) =>
    record(tr('Rebase'), async (r, before) => {
      const b = arg(branch, tr('Branch'))
      const old = await r.refSha(`refs/heads/${b}`)
      await r.rebase(arg(onto, tr('Branch')), b)
      return async (r) => {
        await r.reset(old, 'keep')
        await r.restore(before)
      }
    }),

  abortOperation: async () => (await needRepo().abortOperation(), null),
  continueOperation: async (message?: unknown) => {
    const r = needRepo()
    try {
      await r.continueOperation(typeof message === 'string' ? message : undefined)
    } catch (e) {
      throw await conflictError(r, e)
    }
    return null
  },
  resolveConflict: async (path: string, side: 'ours' | 'theirs') => {
    if (side !== 'ours' && side !== 'theirs') throw new Error(tr('Ungültige Seite: {side}', { side }))
    await needRepo().resolveConflict(arg(path, tr('Pfad')), side)
    return null
  },
  readFile: (path: string) => needRepo().readWorkFile(arg(path, tr('Pfad'))),
  conflictStages: (path: string) => needRepo().conflictStages(arg(path, tr('Pfad'))),
  mergeOverview: () => needRepo().mergeOverview(),
  conflictContext: (path: string) => needRepo().conflictContext(arg(path, tr('Pfad'))),
  runMergeCheck: () => needRepo().runMergeCheck(),
  setRerere: async (on: boolean) => {
    await setRerereGlobal(!!on)
    // during a merge: record the conflicts that are open now, so their resolution is remembered too
    if (on && repo) await repo.rerereRecord()
    return null
  },
  applyTrivial: async (paths?: string[]) => {
    const r = needRepo()
    await autoSnapshot(r, tr('Triviale Konflikte lösen'))
    return r.applyTrivial(Array.isArray(paths) ? paths.map((p) => arg(p, tr('Pfad'))) : undefined)
  },
  regenerateLockfile: async (path: string) => {
    const r = needRepo()
    await autoSnapshot(r, tr('Lockfile neu erzeugen'))
    return r.regenerateLockfile(arg(path, tr('Pfad')))
  },
  saveResolved: async (path: string, content: string, note?: unknown) => (
    await needRepo().saveResolved(arg(path, tr('Pfad')), String(content), typeof note === 'string' ? note.slice(0, 200) : undefined),
    null
  ),
  mergeMessage: () => needRepo().mergeMessage(),
  restoreConflict: async (path: string) => (await needRepo().restoreConflict(arg(path, tr('Pfad'))), null),

  undo: () => undo(),
  snapshots: () => snapshotStore(needRepo()).list(),
  createSnapshot: async (label?: string) => {
    const r = needRepo()
    const data = await r.captureSnapshotData()
    return snapshotStore(r).record({ action: String(label ?? '').trim() || tr('Manueller Snapshot'), ...data })
  },
  restoreSnapshot: async (id: string) => {
    const r = needRepo()
    const entry = await snapshotStore(r).get(arg(id, 'Snapshot'))
    if (!entry) throw new Error(tr('Snapshot nicht gefunden.'))
    await autoSnapshot(r, tr('Vor Wiederherstellung: {action}', { action: entry.action }))
    await r.restoreFromSnapshot(entry)
    return entry.action
  },
  branchStacks: () => needRepo().branchStacks(),
  restackStack: async (branches: string[]) => {
    const r = needRepo()
    if (!Array.isArray(branches) || branches.length < 2) return { restacked: [] }
    await autoSnapshot(r, tr('Stack restacken'))
    return r.restackStack(branches.map((b) => arg(b, tr('Branch'))))
  },
  pushStack: async (branches: string[]) => {
    const r = needRepo()
    if (!Array.isArray(branches) || !branches.length) return null
    await remote(tr('Stack pushen'), false, (o) =>
      r.pushStack(
        branches.map((b) => arg(b, tr('Branch'))),
        o
      )
    )
    return null
  },
  aiCommitMessage: async (amend: boolean) => {
    const r = needRepo()
    const [{ stat, diff }, recent, { branch }, rules] = await Promise.all([
      r.commitPreview(!!amend),
      r.recentSubjects(15),
      r.snap(),
      r.commitRules()
    ])
    if (!diff.trim()) throw new Error(tr('Keine gestagten Änderungen – erst Dateien stagen.'))
    return generateCommitMessage({ branch, recent, stat, diff, rules: conventionPrompt(rules.convention, rules.template) })
  },
  setAiKey: async (key: string) => (await setStoredKey(String(key ?? '')), null),
  copy: async (text: string) => (clipboard.writeText(String(text)), null),

  fetch: async (quiet?: boolean) => {
    const r = needRepo()
    await remote(tr('Fetch'), !!quiet, (o) => r.fetch(o))
    return null
  },
  pull: (mode?: PullMode) => {
    const m: PullMode = mode === 'rebase' || mode === 'merge' ? mode : 'ff'
    return record(tr('Pull'), async (r, before) => {
      await remote(tr('Pull'), false, (o) => r.pull(o, m))
      return moveBack(r, before)
    })
  },
  push: async (force?: boolean) => {
    const r = needRepo()
    await remote(force ? tr('Force-Push') : tr('Push'), false, (o) => r.push(o, !!force))
    // a local checks result that waited for its commit to reach GitHub
    reportWaitingChecks(r.info.path)
    return null
  },
  pushTags: async (name: string | null) => {
    const r = needRepo()
    const n = name === null || name === undefined ? null : arg(name, tr('Tag'))
    await remote(n ? tr('Tag {n} pushen', { n }) : tr('Tags pushen'), false, (o) => r.pushTags(n, o))
    return null
  },
  deleteRemoteTag: async (name: string) => {
    const r = needRepo()
    const n = arg(name, tr('Tag'))
    await remote(tr('Tag {n} auf dem Remote löschen', { n }), false, (o) => r.deleteRemoteTag(n, o))
    return null
  },
  deleteRemoteBranch: async (name: string) => {
    const r = needRepo()
    const n = arg(name, tr('Branch'))
    await remote(tr('{n} löschen', { n }), false, (o) => r.deleteRemoteBranch(n, o))
    return null
  },
  cancelRemote: async () => (remoteAbort?.abort(), null),

  fileLog: (path: string) => needRepo().fileLog(arg(path, tr('Pfad'))),
  blame: (path: string, rev?: string) => needRepo().blame(arg(path, tr('Pfad')), rev ? arg(rev, tr('Commit')) : undefined),
  rebasePlan: (from: string) => needRepo().rebasePlan(arg(from, tr('Commit'))),
  interactiveRebase: (from: string, steps: RebaseStep[]) =>
    record(tr('Interaktiver Rebase'), async (r, before) => {
      if (!Array.isArray(steps)) throw new Error(tr('Ungültige Schritte.'))
      const clean = steps.map((s) => ({ hash: arg(s.hash, tr('Commit')), action: s.action, message: s.message }))
      await r.interactiveRebase(arg(from, tr('Commit')), clean)
      return moveBack(r, before)
    }),

  worktrees: () => needRepo().worktrees(),
  addWorktree: async (path: string, branch: string, create: boolean) => {
    await needRepo().addWorktree(arg(path, tr('Pfad')), arg(branch, tr('Branch')), !!create)
    return null
  },
  removeWorktree: async (path: string) => {
    const r = needRepo()
    const p = arg(path, tr('Pfad'))
    const w = (await worktreeStatus(r)).find((x) => x.path === p)
    const blocker = w && removeBlocker(w)
    if (blocker) throw new Error(blocker)
    await r.removeWorktree(p)
    return null
  },
  worktreeStatus: () => worktreeStatus(needRepo()),
  openWorktreeIn: async (path: string, where: 'editor' | 'terminal') => {
    const p = arg(path, tr('Pfad'))
    // only folders that really are worktrees of this repository
    if (!(await needRepo().worktrees()).some((w) => w.path === p))
      throw new Error(tr('Kein Worktree dieses Repositorys: {path}', { path: p }))
    if (where === 'terminal') await openTerminal(tools, p)
    else await openInEditor(tools, p, p)
    return null
  },
  whatsNew: () => whatsNew(seenStore, needRepo()),
  markSeen: async () => (await markSeen(seenStore, needRepo()), null),
  submodules: () => needRepo().submodules(),
  updateSubmodules: async () => {
    const r = needRepo()
    await remote(tr('Submodule aktualisieren'), false, (o) => r.updateSubmodules(o))
    return null
  },

  aiSplit: async () => {
    const r = needRepo()
    const plan = await splitFiles(r)
    if (plan.files.length === 0) throw new Error(tr('Keine Änderungen zum Aufteilen.'))
    const items = itemIds(plan.files).map(({ id, file, hunk }) => {
      const f = plan.files[file]
      const text =
        hunk === null ? (f.hunks.length ? [...f.header, ...f.hunks.flat()].join('\n') : `(${f.kind} file)`) : f.hunks[hunk].join('\n')
      return { id, path: f.path, label: hunk === null ? `Datei ${f.kind}` : f.hunks[hunk][0].replace(/^(@@[^@]*@@).*$/, '$1'), text }
    })
    const res = await proposeSplit({ recent: await r.recentSubjects(15), items })
    if (!('needKey' in res)) splitPlan = plan
    return res
  },
  applySplit: (commits: SplitCommit[]) => {
    if (!Array.isArray(commits) || commits.length === 0) throw new Error(tr('Keine Commits angegeben.'))
    return applySplit(commits)
  },
  aiResolveConflict: async (path: string) => {
    const r = needRepo()
    const p = arg(path, tr('Pfad'))
    const [content, ours, theirs] = await Promise.all([r.readWorkFile(p), r.sideSummary('ours'), r.sideSummary('theirs')])
    return resolveConflict({ path: p, content, ours, theirs })
  },
  aiResolveConflictBlock: async (path: string, ours: string, theirs: string, base: string | null) =>
    resolveConflictBlock({
      path: arg(path, tr('Pfad')),
      ours: String(ours ?? ''),
      theirs: String(theirs ?? ''),
      base: base === null || base === undefined ? null : String(base)
    }),
  aiSummarize: async (spec: SummarySpec) => {
    const r = needRepo()
    if (spec?.kind === 'since') {
      const from = arg(spec.from, tr('Commit'))
      const parent = await r.refSha(`${from}^`).catch(() => null)
      const t = await r.rangeText(parent, 'HEAD')
      return summarize({ what: tr('{p0} bis HEAD', { p0: from.slice(0, 7) }), ...t })
    }
    if (spec?.kind === 'branch') {
      const b = arg(spec.branch, tr('Branch'))
      const def = await r.defaultBranch()
      if (!def) throw new Error(tr('Kein Standard-Branch (main/master) gefunden.'))
      const base = await r.mergeBase(def, b)
      const t = await r.rangeText(base, b)
      if (!t.log.trim()) throw new Error(tr('„{b}“ hat keine eigenen Commits gegenüber {def}.', { b, def }))
      return summarize({ what: tr('Branch {b} gegenüber {def}', { b, def }), ...t })
    }
    if (spec?.kind === 'news') {
      const t = await newsText(seenStore, r)
      if (!t) throw new Error(tr('Seit deinem letzten Blick gibt es keine neuen Commits.'))
      return summarize({ what: tr('Neue Commits seit dem letzten Blick'), ...t })
    }
    throw new Error(tr('Ungültiger Bereich.'))
  },
  aiDiagnoseCi: async (logs: string) => diagnoseCi(String(logs ?? '')),

  github: () => githubInfo(),
  githubChecks: async (sha: string) => {
    const gh = await githubRepo(needRepo())
    return gh ? github.checks(gh.owner, gh.repo, arg(sha, tr('Commit'))) : null
  },
  pullDetails: async (num: number) => {
    const gh = await githubRepo(needRepo())
    if (!gh) throw new Error(tr('Kein GitHub-Remote (origin) gefunden.'))
    return github.pullDetails(gh.owner, gh.repo, Number(num))
  },
  addPullComment: async (num: number, body: string, opts?: { path?: string; line?: number; commitId?: string }) => {
    const gh = await githubRepo(needRepo())
    if (!gh) throw new Error(tr('Kein GitHub-Remote (origin) gefunden.'))
    return github.addPullComment(gh.owner, gh.repo, Number(num), String(body ?? ''), opts)
  },
  submitPullReview: async (num: number, event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT', body: string) => {
    const gh = await githubRepo(needRepo())
    if (!gh) throw new Error(tr('Kein GitHub-Remote (origin) gefunden.'))
    if (!['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(event)) throw new Error(tr('Ungültige Anfrage.'))
    await github.submitPullReview(gh.owner, gh.repo, Number(num), event, String(body ?? ''))
    return null
  },
  updatePullBase: async (num: number, base: string) => {
    const gh = await githubRepo(needRepo())
    if (!gh) throw new Error(tr('Kein GitHub-Remote (origin) gefunden.'))
    await github.updatePullBase(gh.owner, gh.repo, Number(num), arg(base, tr('Ziel-Branch')))
    return null
  },
  failedChecks: async (sha: string) => {
    const gh = await githubRepo(needRepo())
    if (!gh) return []
    return github.failedChecks(gh.owner, gh.repo, arg(sha, tr('Commit')))
  },
  setGithubToken: async (token: string) => (await github.setToken(String(token ?? '')), null),
  openUrl: async (url: string) => (await openUrl(String(url)), null),
  setAppearance: async (mode: unknown) => {
    // the vibrancy material behind sidebar and title bar follows this, not the page's CSS
    if (mode === 'system' || mode === 'light' || mode === 'dark') nativeTheme.themeSource = mode
    return null
  },
  appSettings: async (): Promise<AppSettings> => {
    const [key, gh, identity, signing, rerere] = await Promise.all([
      getStoredKey().catch(() => null),
      github.tokenSource(),
      globalIdentity(),
      signingConfig(),
      rerereGlobal()
    ])
    return { zoom, aiKey: !!key, githubToken: gh, identity, signing, tools, language, rerere, updateChannel, version: app.getVersion() }
  },
  setZoom: async (value: number) => (setZoom(Number(value) || 1), null),
  setGitIdentity: async (name: string, email: string) => (await setGlobalIdentity(String(name ?? ''), String(email ?? '')), null),
  openInEditor: async (path?: string) => {
    const r = needRepo()
    await openInEditor(tools, r.fullPath(path ? arg(path, tr('Pfad')) : undefined), r.info.path)
    return null
  },
  openTerminal: async () => (await openTerminal(tools, needRepo().info.path), null),
  showInFolder: async (path?: string) => {
    const r = needRepo()
    await showInFolder(r.fullPath(path ? arg(path, tr('Pfad')) : undefined), !!path)
    return null
  },
  setTools: async (t: ToolSettings) => {
    tools = cleanTools(t)
    saveSettings()
    return null
  },
  setLanguage: async (lang: Language) => {
    language = lang === 'en' ? 'en' : 'de'
    setLocale(language)
    saveSettings()
    buildMenu()
    return null
  },
  setUpdateChannel: async (channel: UpdateChannel) => {
    updateChannel = channel === 'beta' ? 'beta' : 'stable'
    saveSettings()
    return null
  },
  checkForUpdates: async (): Promise<UpdateCheck> => checkForUpdates(),
  ignore: async (pattern: string) => (await needRepo().ignore(String(pattern ?? '')), null),

  bisectStart: async (bad: string, good?: string) => (
    await needRepo().bisectStart(arg(bad, tr('Commit')), good ? arg(good, tr('Commit')) : undefined),
    null
  ),
  bisectMark: async (what: 'good' | 'bad' | 'skip', hash?: string) => {
    if (!['good', 'bad', 'skip'].includes(what)) throw new Error(tr('Ungültige Markierung: {what}', { what }))
    await needRepo().bisectMark(what, hash ? arg(hash, tr('Commit')) : undefined)
    return null
  },
  bisectReset: async () => (await needRepo().bisectReset(), null),

  pickaxe: (term: string, mode: PickaxeMode, all: boolean) => {
    const t = String(term ?? '')
    if (t.length > 500 || /[\n\0]/.test(t)) throw new Error(tr('Ungültiger Suchbegriff.'))
    return needRepo().pickaxe(t, mode === 'regex' ? 'regex' : 'string', !!all)
  },
  imagePair: (src: DiffSource) => needRepo().imagePair(checkSource(src)),
  signatures: (hashes: string[]) => {
    const list = (Array.isArray(hashes) ? hashes : []).slice(0, 300).map(String)
    if (!list.every((h) => /^[0-9a-f]{7,64}$/.test(h))) throw new Error(tr('Ungültige Commits.'))
    return needRepo().signatures(list)
  },
  signer: (hash: string) => needRepo().signer(arg(hash, tr('Commit'))),
  setSigning: async (c: SigningConfig) => (
    await setSigningConfig({ commits: !!c?.commits, tags: !!c?.tags, format: c?.format, key: String(c?.key ?? '') }),
    null
  ),

  cherryPickMany: (hashes: string[]) =>
    record(tr('Cherry-Pick'), async (r, before) => (await r.cherryPickMany(commitList(hashes)), moveBack(r, before))),
  revertMany: (hashes: string[]) =>
    record(tr('Revert'), async (r, before) => (await r.revertMany(commitList(hashes)), moveBack(r, before))),
  rangeFiles: (from: string, to: string) => needRepo().rangeFiles(arg(from, tr('Commit')), arg(to, tr('Commit'))),
  sortCommits: (hashes: string[]) => needRepo().sortCommits(commitList(hashes)),

  aiReview: async (kind: 'staged' | 'unpushed') => {
    const r = needRepo()
    const recent = await r.recentSubjects(15)
    if (kind === 'unpushed') {
      const u = await r.unpushed()
      if (!u || !u.diff.trim()) throw new Error(tr('Keine ungepushten Commits zum Prüfen.'))
      return review({
        what: `Commits ${u.from.slice(0, 7)}..${u.to.slice(0, 7)} before pushing`,
        recent,
        stat: u.stat,
        diff: u.diff,
        scope: { kind: 'unpushed', from: u.from, to: u.to }
      })
    }
    const { stat, diff } = await r.commitPreview(false)
    if (!diff.trim()) throw new Error(tr('Keine gestagten Änderungen – erst Dateien stagen.'))
    return review({ what: 'staged changes before committing', recent, stat, diff, scope: { kind: 'staged' } })
  },
  aiExplain: (spec: ExplainSpec) => explainSpec(spec),
  createPullRequest: (pr: NewPullRequest) => createPullRequest(pr),

  lfs: () => needRepo().lfs(),
  lfsTrack: async (pattern: string) => (await needRepo().lfsTrack(arg(pattern, tr('Muster'))), null),
  lfsPull: async () => {
    const r = needRepo()
    await remote(tr('LFS-Dateien laden'), false, (o) => r.lfsPull(o))
    return null
  },
  stash: async (msg: string, opts?: { paths?: string[]; stagedOnly?: boolean }) => (
    await needRepo().stash(String(msg ?? ''), opts ?? {}),
    null
  ),
  stashApply: async (i: number, pop: boolean) => (await needRepo().stashApply(Number(i), !!pop), null),
  stashDrop: async (i: number) => (await needRepo().stashDrop(Number(i)), null),
  stashDetails: (i: number) => needRepo().stashDetails(Number(i)),
  stashBranch: async (i: number, name: string) => (await needRepo().stashBranch(Number(i), arg(name, 'Branch-Name')), null),

  compare: (from: string, to: string, threeDot?: boolean) => needRepo().compare(arg(from, 'Ref'), arg(to, 'Ref'), !!threeDot),
  restoreFileFrom: async (ref: string, path: string) => (await needRepo().restoreFileFrom(arg(ref, 'Commit'), arg(path, 'Pfad')), null),
  addToGitignore: async (pattern: string) => (await needRepo().addToGitignore(String(pattern ?? '')), null),

  remoteList: () => needRepo().remoteList(),
  remoteAdd: async (name: string, url: string) => (await needRepo().remoteAdd(arg(name, 'Remote'), arg(url, 'URL')), null),
  remoteSetUrl: async (name: string, url: string) => (await needRepo().remoteSetUrl(arg(name, 'Remote'), arg(url, 'URL')), null),
  remoteRename: async (oldName: string, newName: string) => (
    await needRepo().remoteRename(arg(oldName, 'Remote'), arg(newName, 'Remote')),
    null
  ),
  remoteRemove: async (name: string) => (await needRepo().remoteRemove(arg(name, 'Remote')), null),

  repoConfig: () => needRepo().repoConfig(),
  setRepoConfig: async (cfg: Partial<RepoConfig>) => (await needRepo().setRepoConfig(cfg ?? {}), null),
  commitRules: () => needRepo().commitRules(),
  // a preview that fails (old Git, unknown ref, …) just shows nothing
  conflictPreview: async (op: ConflictPreviewOp, source: string, target?: string) => {
    if (!['merge', 'rebase', 'cherry-pick'].includes(op)) return null
    return needRepo()
      .conflictPreview(op, arg(source, tr('Branch')), target ? arg(target, tr('Branch')) : undefined)
      .catch(() => null)
  },

  exportPatchDialog: async (hash: string) => {
    const r = needRepo()
    const h = arg(hash, 'Commit')
    const patch = await r.formatPatch(h)
    const opts: Electron.SaveDialogOptions = {
      defaultPath: join(r.info.path, `${h.slice(0, 7)}.patch`),
      filters: [{ name: 'Patch', extensions: ['patch', 'diff'] }]
    }
    const { canceled, filePath } = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (canceled || !filePath) return null
    await writeFile(filePath, patch)
    return filePath
  },
  applyPatchFileDialog: async (asCommit: boolean) => {
    const r = needRepo()
    const opts: Electron.OpenDialogOptions = {
      defaultPath: r.info.path,
      properties: ['openFile'],
      filters: [
        { name: 'Patch', extensions: ['patch', 'diff'] },
        { name: 'Alle Dateien', extensions: ['*'] }
      ]
    }
    const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (canceled || !filePaths[0]) return null
    await r.applyPatchFile(filePaths[0], !!asCommit)
    return filePaths[0]
  }
}

async function confirm(message: string, detail: string, okLabel: string, cancelLabel?: string): Promise<boolean> {
  const opts: Electron.MessageBoxOptions = {
    type: 'warning',
    message,
    detail,
    buttons: [okLabel, cancelLabel || tr('Abbrechen')],
    defaultId: 1,
    cancelId: 1
  }
  const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  return response === 0
}

// Every UI call arrives on one channel as (method, args) and answers with a Result.
ipcMain.handle(CHANNEL.invoke, async (event, method: GitMethod, args: unknown) => {
  if (event.sender !== win?.webContents) return { ok: false, error: tr('Unbekannter Absender') } satisfies Result<never>
  const list = Array.isArray(args) ? args : []
  if (method === 'confirm') {
    const [m, d, ok, cancel] = list as [string, string, string, string?]
    return confirm(String(m), String(d ?? ''), String(ok ?? 'OK'), cancel ? String(cancel) : undefined)
  }
  const fn = Object.hasOwn(handlers, method) ? handlers[method as keyof typeof handlers] : undefined
  if (!fn) return { ok: false, error: tr('Unbekannte Aktion: {p0}', { p0: String(method) }) } satisfies Result<never>
  try {
    return { ok: true, data: await fn(...list) }
  } catch (e) {
    return failure(e)
  }
})

// ---- menu ----------------------------------------------------------------------

const sendTheme = (mode: ThemeMode) => win?.webContents.send(CHANNEL.theme, mode)

function buildMenu() {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            role: 'appMenu' as const,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              {
                label: tr('Einstellungen…'),
                accelerator: 'CommandOrControl+,',
                click: () => win?.webContents.send(CHANNEL.command, 'settings')
              },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const }
            ]
          }
        ]
      : []),
    {
      label: tr('Bearbeiten'),
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        ...(isMac
          ? []
          : [
              { type: 'separator' as const },
              { label: tr('Einstellungen…'), accelerator: 'Ctrl+,', click: () => win?.webContents.send(CHANNEL.command, 'settings') }
            ])
      ]
    },
    {
      label: tr('Darstellung'),
      submenu: [
        { label: tr('Text größer'), accelerator: 'CommandOrControl+=', click: () => setZoom(zoom + 0.1) },
        // also catch ⌘+ on layouts where + needs Shift
        { label: tr('Text größer'), accelerator: 'CommandOrControl+Plus', click: () => setZoom(zoom + 0.1), visible: false },
        { label: tr('Text kleiner'), accelerator: 'CommandOrControl+-', click: () => setZoom(zoom - 0.1) },
        { label: tr('Originalgröße'), accelerator: 'CommandOrControl+0', click: () => setZoom(1) },
        { type: 'separator' },
        { label: tr('Erscheinungsbild: System'), click: () => sendTheme('system') },
        { label: tr('Erscheinungsbild: Hell'), click: () => sendTheme('light') },
        { label: tr('Erscheinungsbild: Dunkel'), click: () => sendTheme('dark') },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- updates ----------------------------------------------------------------------

/**
 * Signed release builds update themselves from GitHub Releases (see package.json "publish").
 * The beta channel also takes prereleases; electron-updater would otherwise enable them by
 * itself whenever the running version is a prerelease, so it is always set explicitly.
 */
async function checkForUpdates(): Promise<UpdateCheck> {
  if (!app.isPackaged) return { status: 'unsupported' }
  let autoUpdater: import('electron-updater').AppUpdater
  try {
    autoUpdater = (await import('electron-updater')).default.autoUpdater
  } catch {
    return { status: 'unsupported' }
  }
  autoUpdater.allowPrerelease = updateChannel === 'beta'
  let result: Awaited<ReturnType<typeof autoUpdater.checkForUpdatesAndNotify>>
  try {
    result = await autoUpdater.checkForUpdatesAndNotify()
  } catch (e) {
    // electron-updater's messages carry the whole HTTP response; keep the first line
    const message = (e instanceof Error ? e.message : String(e)).split('\n')[0].trim()
    throw new Error(/\b404\b/.test(message) ? tr('Auf GitHub wurde kein passendes Release gefunden.') : message)
  }
  if (!result || !result.isUpdateAvailable) return { status: 'none', version: result?.updateInfo.version }
  return { status: 'available', version: result.updateInfo.version }
}

// ---- start -----------------------------------------------------------------------

function createWindow(title: string) {
  const isMac = process.platform === 'darwin'
  win = new BrowserWindow({
    width: 1440,
    height: 880,
    minWidth: 980,
    minHeight: 600,
    title,
    show: false,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 15 },
    // macOS: the sidebar and title bar let the desktop shine through, like Finder or Mail
    ...(isMac ? { vibrancy: 'sidebar' as const, visualEffectState: 'followWindow' as const, backgroundColor: '#00000000' } : {}),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  // keep the repository name as the window title instead of the page's <title>
  win.on('page-title-updated', (e) => e.preventDefault())
  win.webContents.on('did-finish-load', () => {
    win?.webContents.setZoomFactor(zoom)
    // Optional UI steps for automated checks.
    if (process.env.GITWERK_EVAL) setTimeout(() => win?.webContents.executeJavaScript(process.env.GITWERK_EVAL!).catch(() => {}), 1500)
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  win.on('closed', () => (win = null))
}

async function start() {
  widenPath()
  await app.whenReady()
  // The packaged app gets its icon from build/ via electron-builder; in development set it by hand.
  if (!app.isPackaged && process.platform === 'darwin') app.dock?.setIcon(join(app.getAppPath(), 'build/icon.png'))
  const saved0 = await readJson<{ zoom?: number; tools?: Partial<ToolSettings>; language?: Language; updateChannel?: UpdateChannel }>(
    settingsFile,
    {}
  )
  updateChannel = saved0.updateChannel === 'beta' ? 'beta' : 'stable'
  zoom = saved0.zoom ?? 1
  tools = cleanTools(saved0.tools)
  language = saved0.language === 'en' ? 'en' : 'de'
  setLocale(language)

  // A repository can be passed on the command line or via GITWERK_OPEN;
  // otherwise the most recently opened one is reopened. If it no longer
  // exists the start page is shown.
  const cliArgs = process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith('-'))
  const saved = ephemeral ? null : await readJson<{ open?: string[]; active?: string | null } | null>(tabsFile, null)
  for (const p of saved?.open ?? []) {
    const r = await Repo.open(p).catch(() => null)
    if (r && !sessions.has(r.info.path)) sessions.set(r.info.path, { repo: r, undo: [] })
  }
  const startPath = process.env.GITWERK_OPEN || cliArgs[0] || (saved ? saved.active : (await loadRecent())[0])
  if (startPath) await openPath(startPath).catch(() => {})
  if (app.isPackaged) checkForUpdates().catch(() => {})

  buildMenu()
  const opened = repo as Repo | null
  createWindow(opened ? `${opened.info.name} — Gitwerk` : 'Gitwerk')

  app.on('activate', () => {
    if (!win) createWindow(repo ? `${repo.info.name} — Gitwerk` : 'Gitwerk')
  })
}

onShipUpdate((s) => {
  win?.webContents.send(CHANNEL.ship, s)
  if (!s.running) notifyChanged()
})

onLocalChecksUpdate((r) => win?.webContents.send(CHANNEL.localChecks, r))
app.on('will-quit', () => stopAllLocalChecks())

// A running /ship would die with Gitwerk anyway: say so before quitting.
let quitConfirmed = false
app.on('before-quit', (e) => {
  if (quitConfirmed || !shipRunning()) return
  const opts: Electron.MessageBoxSyncOptions = {
    type: 'warning',
    message: tr('Claude Code läuft noch.'),
    detail: tr(
      'Beim Beenden wird der Lauf abgebrochen. Der Pull Request bleibt bestehen, wird aber nicht weiter betreut. Du kannst den Lauf nach dem Neustart fortsetzen.'
    ),
    buttons: [tr('Beenden'), tr('Abbrechen')],
    defaultId: 1,
    cancelId: 1
  }
  const answer = win ? dialog.showMessageBoxSync(win, opts) : dialog.showMessageBoxSync(opts)
  if (answer !== 0) return e.preventDefault()
  quitConfirmed = true
  stopAllShips()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

start()
