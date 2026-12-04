import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { globalIdentity, Repo, setGlobalIdentity, setSigningConfig, signingConfig, type RemoteOpts, type Snap } from './git'
import { explain, explainGitError, generateCommitMessage, getStoredKey, proposeSplit, resolveConflict, review, setStoredKey, summarize } from './ai'
import { cleanTools, DEFAULT_TOOLS, openInEditor, openTerminal, showInFolder, widenPath } from './tools'
import * as github from './github'
import { CHANNEL, type GitMethod, type ThemeMode } from '../shared/rpc'
import { buildHunkPatch, itemIds, parsePatch, type FilePatch } from '../shared/patch'
import { explainError } from '../shared/errors'
import { setLocale } from '../shared/i18n'
import type {
  AppSettings,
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
  RemoteProgress,
  RepoConfig,
  ResetMode,
  Result,
  SplitCommit,
  SummarySpec,
  Tabs,
} from '../shared/types'

let win: BrowserWindow | null = null
let repo: Repo | null = null
let watcher: FSWatcher | null = null
let changeTimer: ReturnType<typeof setTimeout> | null = null

// Tests can point the app at a separate settings folder.
if (process.env.GITWERK_USER_DATA) app.setPath('userData', process.env.GITWERK_USER_DATA)
const dataDir = app.getPath('userData')
const recentFile = join(dataDir, 'recent.json')
const settingsFile = join(dataDir, 'settings.json')
const tabsFile = join(dataDir, 'tabs.json')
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

const saveSettings = () => writeJson(settingsFile, { zoom, tools, language }).catch(() => {})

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
  if (!v || v.startsWith('-')) throw new Error(`Ungültiger ${what}: "${value}"`)
  return v
}

function needRepo(): Repo {
  if (!repo) throw new Error('Kein Repository geöffnet.')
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
  return new Error('Konflikte gefunden. Löse sie in der Liste „Konflikte“ und klicke dann „Fortsetzen“ – oder brich ab.')
}

/** Runs an action that returns how to undo it, and remembers that. */
async function record(label: string, act: (r: Repo, before: Snap) => Promise<UndoFn | null>): Promise<null> {
  const r = needRepo()
  const before = await r.snap()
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
  if (!e) throw new Error('Nichts zum Rückgängigmachen.')
  if (await r.operation()) throw new Error('Erst den laufenden Merge/Rebase abschließen oder abbrechen.')
  const now = await r.snap()
  if (now.head !== e.after.head || now.branch !== e.after.branch) {
    undoStack = []
    throw new Error('Das Repository wurde seitdem verändert – „Rückgängig“ ist nicht mehr möglich.')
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
    },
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
  if (remoteAbort) throw new Error('Es läuft bereits eine Netzwerkaktion.')
  const ac = new AbortController()
  remoteAbort = ac
  const send = (p: RemoteProgress) => !quiet && win?.webContents.send(CHANNEL.progress, p)
  send({ label, stage: '', percent: null })
  try {
    return await fn({ signal: ac.signal, onProgress: quiet ? undefined : (stage, percent) => send({ label, stage, percent }) })
  } catch (e) {
    if (ac.signal.aborted) throw new Error(`${label} abgebrochen.`)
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
  for (const path of untracked)
    if (!tracked.has(path)) files.push({ path, header: [], hunks: [], whole: true, kind: 'neu' })
  return { diff, untracked, files }
}

async function applySplit(commits: SplitCommit[]) {
  const r = needRepo()
  if (!splitPlan) throw new Error('Kein Vorschlag vorhanden.')
  const now = await splitFiles(r)
  if (now.diff !== splitPlan.diff || now.untracked.join('\0') !== splitPlan.untracked.join('\0'))
    throw new Error('Die Änderungen haben sich seit dem Vorschlag geändert – bitte neu aufteilen lassen.')
  const ids = new Map(itemIds(now.files).map((i) => [i.id, i]))
  const used = new Set<string>()
  for (const c of commits) {
    if (!String(c.summary ?? '').trim()) throw new Error('Jeder Commit braucht eine Zusammenfassung.')
    for (const id of c.items) {
      if (!ids.has(id) || used.has(id)) throw new Error(`Ungültige Zuordnung: ${id}`)
      used.add(id)
    }
  }
  const files = now.files
  splitPlan = null
  return record(commits.length === 1 ? 'Commit' : `${commits.length} Commits`, async (r, before) => {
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
  const base: GitHubInfo = { ...gh, url: `https://github.com/${gh.owner}/${gh.repo}`, auth: false, pulls: [], current: null, compareUrl: null, defaultBranch: null, checks: null, error: null }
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

function openUrl(url: string) {
  // only web pages, and only GitHub, so a crafted link cannot start other programs
  if (!/^https:\/\/github\.com\//.test(url)) throw new Error('Nur GitHub-Links werden geöffnet.')
  return shell.openExternal(url)
}

/** Checks a diff source from the window before git sees it. */
function checkSource(src: DiffSource): DiffSource {
  if (!src || typeof src !== 'object') throw new Error('Ungültige Quelle.')
  const path = arg(src.path, 'Pfad')
  if (src.kind === 'commit') return { kind: 'commit', hash: arg(src.hash, 'Commit'), path }
  if (src.kind === 'range') return { kind: 'range', from: arg(src.from, 'Commit'), to: arg(src.to, 'Commit'), path }
  if (src.kind === 'stash') return { kind: 'stash', index: Number(src.index) || 0, path }
  if (src.kind === 'compare') return { kind: 'compare', from: arg(src.from, 'Ref'), to: arg(src.to, 'Ref'), threeDot: !!src.threeDot, path }
  if (src.kind === 'working') return { kind: 'working', path, staged: !!src.staged, untracked: !!src.untracked }
  throw new Error('Ungültige Quelle.')
}

function commitList(hashes: string[]): string[] {
  if (!Array.isArray(hashes) || hashes.length === 0) throw new Error('Keine Commits angegeben.')
  return hashes.slice(0, 500).map((h) => arg(h, 'Commit'))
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
          s.operation ? `in progress: ${s.operation}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : ''
    return explainGitError({ message: String(spec.message ?? ''), action: String(spec.action ?? ''), state })
  }
  if (spec?.kind === 'commit') {
    const hash = arg(spec.hash, 'Commit')
    const [t, pr] = await Promise.all([r.commitText(hash), pullText(r, hash)])
    return explain({ kind: 'commit', context: '', message: `${t.message}\n${t.stat}`, diff: t.diff, pr })
  }
  if (spec?.kind === 'line') {
    const path = arg(spec.path, 'Pfad')
    const hash = arg(spec.hash, 'Commit')
    const line = Math.max(1, Math.floor(Number(spec.line) || 1))
    const [text, t, pr] = await Promise.all([
      r.fileText(path, spec.rev ? arg(spec.rev, 'Commit') : undefined).catch(() => ''),
      r.commitText(hash, path),
      pullText(r, hash),
    ])
    const lines = text.split('\n')
    const from = Math.max(0, line - 16)
    const context = lines
      .slice(from, line + 15)
      .map((l, i) => `${from + i + 1 === line ? '>>' : '  '} ${String(from + i + 1).padStart(4)} ${l}`)
      .join('\n')
    return explain({ kind: 'code', context: `${path}\n${context}`, message: t.message, diff: t.diff, pr })
  }
  throw new Error('Ungültige Anfrage.')
}

// ---- creating pull requests ------------------------------------------------------------

async function createPullRequest(pr: NewPullRequest) {
  const r = needRepo()
  const gh = await githubRepo(r)
  if (!gh) throw new Error('Kein GitHub-Remote (origin) gefunden.')
  const title = String(pr?.title ?? '').trim()
  if (!title) throw new Error('Der Pull Request braucht einen Titel.')
  const base = arg(pr?.base, 'Ziel-Branch')
  let s = await r.status()
  if (!s.branch || s.detached) throw new Error('Erst einen Branch auschecken.')
  if (!s.tracking || s.ahead > 0) {
    // the branch has to be on GitHub first
    await remote('Push', false, (o) => r.push(o))
    s = await r.status()
  }
  const head = s.tracking ? s.tracking.replace(/^[^/]+\//, '') : s.branch!
  if (head === base) throw new Error('Quell- und Ziel-Branch sind gleich.')
  return github.createPull(gh.owner, gh.repo, { title, body: String(pr?.body ?? ''), head, base, draft: !!pr?.draft })
}

// ---- RPC handlers ------------------------------------------------------------

type Handler = (...args: any[]) => Promise<unknown>

const handlers: Record<Exclude<GitMethod, 'confirm'>, Handler> = {
  openDialog: async () => {
    const dir = await chooseFolder()
    return dir ? openPath(dir) : null
  },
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
    const r = await remote('Klonen', false, (o) => Repo.clone(u, dir, o))
    await setRepo(r)
    return r.info
  },
  recent: () => loadRecent(),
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
  diff: (src: DiffSource) => needRepo().diff(checkSource(src)),
  commitDetails: (hash: string) => needRepo().commitDetails(arg(hash, 'Commit')),
  stage: async (paths: string[]) => (await needRepo().stage(paths), null),
  unstage: async (paths: string[]) => (await needRepo().unstage(paths), null),
  discard: async (f: FileChange) => (await needRepo().discard(f), null),
  applyPatch: async (patch: string, mode: PatchMode) => {
    if (!['stage', 'unstage', 'discard'].includes(mode)) throw new Error(`Ungültiger Modus: ${mode}`)
    await needRepo().applyPatch(String(patch), mode)
    return null
  },
  commit: (msg: string, amend: boolean, sign?: boolean) => {
    if (!String(msg ?? '').trim()) throw new Error('Die Commit-Nachricht ist leer.')
    return record(amend ? 'Amend' : 'Commit', async (r, before) => {
      await r.commit(msg, !!amend, !!sign)
      const old = before.head
      return old ? (r) => r.reset(old, 'soft') : null
    })
  },
  lastMessage: () => needRepo().lastMessage(),

  checkout: (name: string, remote: boolean) =>
    record('Checkout', async (r, before) => {
      await r.checkout(arg(name, 'Branch'), !!remote)
      return (r) => r.restore(before)
    }),
  checkoutCommit: (hash: string) =>
    record('Checkout', async (r, before) => {
      await r.checkoutCommit(arg(hash, 'Commit'))
      return (r) => r.restore(before)
    }),
  createBranch: (name: string, co: boolean, at?: string) =>
    record(`Branch ${name} erstellen`, async (r, before) => {
      const n = arg(name, 'Branch-Name')
      await r.createBranchAt(n, at ? arg(at, 'Commit') : 'HEAD', !!co)
      return async (r) => {
        if (co) await r.restore(before)
        await r.forceDeleteBranch(n)
      }
    }),
  deleteBranch: (name: string) =>
    record(`Branch ${name} löschen`, async (r) => {
      const n = arg(name, 'Branch')
      const sha = await r.refSha(`refs/heads/${n}`)
      await r.deleteBranch(n)
      return (r) => r.createBranchAt(n, sha, false)
    }),
  renameBranch: (from: string, to: string) =>
    record('Umbenennen', async (r) => {
      const a = arg(from, 'Branch')
      const b = arg(to, 'Branch-Name')
      await r.renameBranch(a, b)
      return (r) => r.renameBranch(b, a)
    }),
  createTag: (name: string, at: string, message: string) =>
    record(`Tag ${name} erstellen`, async (r) => {
      const n = arg(name, 'Tag-Name')
      await r.createTag(n, arg(at, 'Commit'), String(message ?? '').trim())
      return (r) => r.deleteTag(n)
    }),
  deleteTag: (name: string) =>
    record(`Tag ${name} löschen`, async (r) => {
      const n = arg(name, 'Tag')
      const sha = await r.refSha(`refs/tags/${n}`)
      await r.deleteTag(n)
      return (r) => r.setRef(`refs/tags/${n}`, sha)
    }),

  merge: (name: string, mode?: MergeMode) => {
    const m: MergeMode = mode === 'no-ff' || mode === 'squash' ? mode : 'default'
    return record(m === 'squash' ? 'Squash-Merge' : 'Merge', async (r, before) => {
      await r.merge(arg(name, 'Branch'), m)
      return m === 'squash' ? null : moveBack(r, before)
    })
  },
  cherryPick: (hash: string) => record('Cherry-Pick', async (r, before) => (await r.cherryPick(arg(hash, 'Commit')), moveBack(r, before))),
  revert: (hash: string) => record('Revert', async (r, before) => (await r.revert(arg(hash, 'Commit')), moveBack(r, before))),
  rebase: (onto: string) => record('Rebase', async (r, before) => (await r.rebase(arg(onto, 'Branch')), moveBack(r, before))),
  reset: (hash: string, mode: ResetMode) =>
    record(`Reset (${mode})`, async (r, before) => {
      if (!['soft', 'mixed', 'hard'].includes(mode)) throw new Error(`Ungültiger Modus: ${mode}`)
      await r.reset(arg(hash, 'Commit'), mode)
      const old = before.head
      // After a hard reset the discarded changes are gone; --keep refuses to overwrite new ones.
      return old ? (r) => r.reset(old, mode === 'hard' ? 'keep' : mode) : null
    }),
  // Drag & drop: these may switch branches first, so undo moves the branch back and then
  // returns to the branch that was checked out before.
  mergeInto: (source: string, target: string, mode?: MergeMode) => {
    const m: MergeMode = mode === 'no-ff' || mode === 'squash' ? mode : 'default'
    return record(m === 'squash' ? 'Squash-Merge' : 'Merge', async (r, before) => {
      const t = arg(target, 'Branch')
      const old = await r.refSha(`refs/heads/${t}`)
      await r.mergeInto(arg(source, 'Branch'), t, m)
      if (m === 'squash') return null
      return async (r) => {
        await r.reset(old, 'keep')
        await r.restore(before)
      }
    })
  },
  reflog: () => needRepo().reflog(),
  cherryPickTo: (hash: string, target: string) =>
    record('Cherry-Pick', async (r, before) => {
      const t = arg(target, 'Branch')
      const old = await r.refSha(`refs/heads/${t}`)
      await r.cherryPickTo(arg(hash, 'Commit'), t)
      return async (r) => {
        await r.reset(old, 'keep')
        await r.restore(before)
      }
    }),
  rebaseOnto: (branch: string, onto: string) =>
    record('Rebase', async (r, before) => {
      const b = arg(branch, 'Branch')
      const old = await r.refSha(`refs/heads/${b}`)
      await r.rebase(arg(onto, 'Branch'), b)
      return async (r) => {
        await r.reset(old, 'keep')
        await r.restore(before)
      }
    }),

  abortOperation: async () => (await needRepo().abortOperation(), null),
  continueOperation: async () => {
    const r = needRepo()
    try {
      await r.continueOperation()
    } catch (e) {
      throw await conflictError(r, e)
    }
    return null
  },
  resolveConflict: async (path: string, side: 'ours' | 'theirs') => {
    if (side !== 'ours' && side !== 'theirs') throw new Error(`Ungültige Seite: ${side}`)
    await needRepo().resolveConflict(arg(path, 'Pfad'), side)
    return null
  },
  readFile: (path: string) => needRepo().readWorkFile(arg(path, 'Pfad')),
  saveResolved: async (path: string, content: string) => (await needRepo().saveResolved(arg(path, 'Pfad'), String(content)), null),

  undo: () => undo(),
  aiCommitMessage: async (amend: boolean) => {
    const r = needRepo()
    const [{ stat, diff }, recent, { branch }] = await Promise.all([r.commitPreview(!!amend), r.recentSubjects(15), r.snap()])
    if (!diff.trim()) throw new Error('Keine gestagten Änderungen – erst Dateien stagen.')
    return generateCommitMessage({ branch, recent, stat, diff })
  },
  setAiKey: async (key: string) => (await setStoredKey(String(key ?? '')), null),
  copy: async (text: string) => (clipboard.writeText(String(text)), null),

  fetch: async (quiet?: boolean) => {
    const r = needRepo()
    await remote('Fetch', !!quiet, (o) => r.fetch(o))
    return null
  },
  pull: (mode?: PullMode) => {
    const m: PullMode = mode === 'rebase' || mode === 'merge' ? mode : 'ff'
    return record('Pull', async (r, before) => {
      await remote('Pull', false, (o) => r.pull(o, m))
      return moveBack(r, before)
    })
  },
  push: async (force?: boolean) => {
    const r = needRepo()
    await remote(force ? 'Force-Push' : 'Push', false, (o) => r.push(o, !!force))
    return null
  },
  pushTags: async (name: string | null) => {
    const r = needRepo()
    const n = name === null || name === undefined ? null : arg(name, 'Tag')
    await remote(n ? `Tag ${n} pushen` : 'Tags pushen', false, (o) => r.pushTags(n, o))
    return null
  },
  deleteRemoteTag: async (name: string) => {
    const r = needRepo()
    const n = arg(name, 'Tag')
    await remote(`Tag ${n} auf dem Remote löschen`, false, (o) => r.deleteRemoteTag(n, o))
    return null
  },
  deleteRemoteBranch: async (name: string) => {
    const r = needRepo()
    const n = arg(name, 'Branch')
    await remote(`${n} löschen`, false, (o) => r.deleteRemoteBranch(n, o))
    return null
  },
  cancelRemote: async () => (remoteAbort?.abort(), null),

  fileLog: (path: string) => needRepo().fileLog(arg(path, 'Pfad')),
  blame: (path: string, rev?: string) => needRepo().blame(arg(path, 'Pfad'), rev ? arg(rev, 'Commit') : undefined),
  rebasePlan: (from: string) => needRepo().rebasePlan(arg(from, 'Commit')),
  interactiveRebase: (from: string, steps: RebaseStep[]) =>
    record('Interaktiver Rebase', async (r, before) => {
      if (!Array.isArray(steps)) throw new Error('Ungültige Schritte.')
      const clean = steps.map((s) => ({ hash: arg(s.hash, 'Commit'), action: s.action, message: s.message }))
      await r.interactiveRebase(arg(from, 'Commit'), clean)
      return moveBack(r, before)
    }),

  worktrees: () => needRepo().worktrees(),
  addWorktree: async (path: string, branch: string, create: boolean) => {
    await needRepo().addWorktree(arg(path, 'Pfad'), arg(branch, 'Branch'), !!create)
    return null
  },
  removeWorktree: async (path: string) => (await needRepo().removeWorktree(arg(path, 'Pfad')), null),
  submodules: () => needRepo().submodules(),
  updateSubmodules: async () => {
    const r = needRepo()
    await remote('Submodule aktualisieren', false, (o) => r.updateSubmodules(o))
    return null
  },

  aiSplit: async () => {
    const r = needRepo()
    const plan = await splitFiles(r)
    if (plan.files.length === 0) throw new Error('Keine Änderungen zum Aufteilen.')
    const items = itemIds(plan.files).map(({ id, file, hunk }) => {
      const f = plan.files[file]
      const text = hunk === null ? (f.hunks.length ? [...f.header, ...f.hunks.flat()].join('\n') : `(${f.kind} file)`) : f.hunks[hunk].join('\n')
      return { id, path: f.path, label: hunk === null ? `Datei ${f.kind}` : f.hunks[hunk][0].replace(/^(@@[^@]*@@).*$/, '$1'), text }
    })
    const res = await proposeSplit({ recent: await r.recentSubjects(15), items })
    if (!('needKey' in res)) splitPlan = plan
    return res
  },
  applySplit: (commits: SplitCommit[]) => {
    if (!Array.isArray(commits) || commits.length === 0) throw new Error('Keine Commits angegeben.')
    return applySplit(commits)
  },
  aiResolveConflict: async (path: string) => {
    const r = needRepo()
    const p = arg(path, 'Pfad')
    const [content, ours, theirs] = await Promise.all([r.readWorkFile(p), r.sideSummary('ours'), r.sideSummary('theirs')])
    return resolveConflict({ path: p, content, ours, theirs })
  },
  aiSummarize: async (spec: SummarySpec) => {
    const r = needRepo()
    if (spec?.kind === 'since') {
      const from = arg(spec.from, 'Commit')
      const parent = await r.refSha(`${from}^`).catch(() => null)
      const t = await r.rangeText(parent, 'HEAD')
      return summarize({ what: `${from.slice(0, 7)} bis HEAD`, ...t })
    }
    if (spec?.kind === 'branch') {
      const b = arg(spec.branch, 'Branch')
      const def = await r.defaultBranch()
      if (!def) throw new Error('Kein Standard-Branch (main/master) gefunden.')
      const base = await r.mergeBase(def, b)
      const t = await r.rangeText(base, b)
      if (!t.log.trim()) throw new Error(`„${b}“ hat keine eigenen Commits gegenüber ${def}.`)
      return summarize({ what: `Branch ${b} gegenüber ${def}`, ...t })
    }
    throw new Error('Ungültiger Bereich.')
  },

  github: () => githubInfo(),
  githubChecks: async (sha: string) => {
    const gh = await githubRepo(needRepo())
    return gh ? github.checks(gh.owner, gh.repo, arg(sha, 'Commit')) : null
  },
  setGithubToken: async (token: string) => (await github.setToken(String(token ?? '')), null),
  openUrl: async (url: string) => (await openUrl(String(url)), null),
  appSettings: async (): Promise<AppSettings> => {
    const [key, gh, identity, signing] = await Promise.all([getStoredKey().catch(() => null), github.tokenSource(), globalIdentity(), signingConfig()])
    return { zoom, aiKey: !!key, githubToken: gh, identity, signing, tools, language }
  },
  setZoom: async (value: number) => (setZoom(Number(value) || 1), null),
  setGitIdentity: async (name: string, email: string) => (await setGlobalIdentity(String(name ?? ''), String(email ?? '')), null),
  openInEditor: async (path?: string) => {
    const r = needRepo()
    await openInEditor(tools, r.fullPath(path ? arg(path, 'Pfad') : undefined), r.info.path)
    return null
  },
  openTerminal: async () => (await openTerminal(tools, needRepo().info.path), null),
  showInFolder: async (path?: string) => {
    const r = needRepo()
    await showInFolder(r.fullPath(path ? arg(path, 'Pfad') : undefined), !!path)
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
  ignore: async (pattern: string) => (await needRepo().ignore(String(pattern ?? '')), null),

  bisectStart: async (bad: string, good?: string) => (await needRepo().bisectStart(arg(bad, 'Commit'), good ? arg(good, 'Commit') : undefined), null),
  bisectMark: async (what: 'good' | 'bad' | 'skip', hash?: string) => {
    if (!['good', 'bad', 'skip'].includes(what)) throw new Error(`Ungültige Markierung: ${what}`)
    await needRepo().bisectMark(what, hash ? arg(hash, 'Commit') : undefined)
    return null
  },
  bisectReset: async () => (await needRepo().bisectReset(), null),

  pickaxe: (term: string, mode: PickaxeMode, all: boolean) => {
    const t = String(term ?? '')
    if (t.length > 500 || /[\n\0]/.test(t)) throw new Error('Ungültiger Suchbegriff.')
    return needRepo().pickaxe(t, mode === 'regex' ? 'regex' : 'string', !!all)
  },
  imagePair: (src: DiffSource) => needRepo().imagePair(checkSource(src)),
  signatures: (hashes: string[]) => {
    const list = (Array.isArray(hashes) ? hashes : []).slice(0, 300).map(String)
    if (!list.every((h) => /^[0-9a-f]{7,64}$/.test(h))) throw new Error('Ungültige Commits.')
    return needRepo().signatures(list)
  },
  signer: (hash: string) => needRepo().signer(arg(hash, 'Commit')),
  setSigning: async (c: SigningConfig) => (await setSigningConfig({ commits: !!c?.commits, tags: !!c?.tags, format: c?.format, key: String(c?.key ?? '') }), null),

  cherryPickMany: (hashes: string[]) =>
    record('Cherry-Pick', async (r, before) => (await r.cherryPickMany(commitList(hashes)), moveBack(r, before))),
  revertMany: (hashes: string[]) => record('Revert', async (r, before) => (await r.revertMany(commitList(hashes)), moveBack(r, before))),
  rangeFiles: (from: string, to: string) => needRepo().rangeFiles(arg(from, 'Commit'), arg(to, 'Commit')),
  sortCommits: (hashes: string[]) => needRepo().sortCommits(commitList(hashes)),

  aiReview: async (kind: 'staged' | 'unpushed') => {
    const r = needRepo()
    const recent = await r.recentSubjects(15)
    if (kind === 'unpushed') {
      const u = await r.unpushed()
      if (!u || !u.diff.trim()) throw new Error('Keine ungepushten Commits zum Prüfen.')
      return review({ what: `Commits ${u.from.slice(0, 7)}..${u.to.slice(0, 7)} before pushing`, recent, stat: u.stat, diff: u.diff, scope: { kind: 'unpushed', from: u.from, to: u.to } })
    }
    const { stat, diff } = await r.commitPreview(false)
    if (!diff.trim()) throw new Error('Keine gestagten Änderungen – erst Dateien stagen.')
    return review({ what: 'staged changes before committing', recent, stat, diff, scope: { kind: 'staged' } })
  },
  aiExplain: (spec: ExplainSpec) => explainSpec(spec),
  createPullRequest: (pr: NewPullRequest) => createPullRequest(pr),

  lfs: () => needRepo().lfs(),
  lfsTrack: async (pattern: string) => (await needRepo().lfsTrack(arg(pattern, 'Muster')), null),
  lfsPull: async () => {
    const r = needRepo()
    await remote('LFS-Dateien laden', false, (o) => r.lfsPull(o))
    return null
  },
  stash: async (msg: string, opts?: { paths?: string[]; stagedOnly?: boolean }) =>
    (await needRepo().stash(String(msg ?? ''), opts ?? {}), null),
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
  remoteRename: async (oldName: string, newName: string) => (await needRepo().remoteRename(arg(oldName, 'Remote'), arg(newName, 'Remote')), null),
  remoteRemove: async (name: string) => (await needRepo().remoteRemove(arg(name, 'Remote')), null),

  repoConfig: () => needRepo().repoConfig(),
  setRepoConfig: async (cfg: Partial<RepoConfig>) => (await needRepo().setRepoConfig(cfg ?? {}), null),

  exportPatchDialog: async (hash: string) => {
    const r = needRepo()
    const h = arg(hash, 'Commit')
    const patch = await r.formatPatch(h)
    const opts: Electron.SaveDialogOptions = {
      defaultPath: join(r.info.path, `${h.slice(0, 7)}.patch`),
      filters: [{ name: 'Patch', extensions: ['patch', 'diff'] }],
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
      filters: [{ name: 'Patch', extensions: ['patch', 'diff'] }, { name: 'Alle Dateien', extensions: ['*'] }],
    }
    const { canceled, filePaths } = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (canceled || !filePaths[0]) return null
    await r.applyPatchFile(filePaths[0], !!asCommit)
    return filePaths[0]
  },
}

async function confirm(message: string, detail: string, okLabel: string): Promise<boolean> {
  const opts: Electron.MessageBoxOptions = {
    type: 'warning',
    message,
    detail,
    buttons: [okLabel, 'Abbrechen'],
    defaultId: 1,
    cancelId: 1,
  }
  const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  return response === 0
}

// Every UI call arrives on one channel as (method, args) and answers with a Result.
ipcMain.handle(CHANNEL.invoke, async (event, method: GitMethod, args: unknown) => {
  if (event.sender !== win?.webContents) return { ok: false, error: 'Unbekannter Absender' } satisfies Result<never>
  const list = Array.isArray(args) ? args : []
  if (method === 'confirm') {
    const [m, d, ok] = list as [string, string, string]
    return confirm(String(m), String(d ?? ''), String(ok ?? 'OK'))
  }
  const fn = Object.hasOwn(handlers, method) ? handlers[method as keyof typeof handlers] : undefined
  if (!fn) return { ok: false, error: `Unbekannte Aktion: ${String(method)}` } satisfies Result<never>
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
              { label: 'Einstellungen…', accelerator: 'CommandOrControl+,', click: () => win?.webContents.send(CHANNEL.command, 'settings') },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'Bearbeiten',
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
              { label: 'Einstellungen…', accelerator: 'Ctrl+,', click: () => win?.webContents.send(CHANNEL.command, 'settings') },
            ]),
      ],
    },
    {
      label: 'Darstellung',
      submenu: [
        { label: 'Text größer', accelerator: 'CommandOrControl+=', click: () => setZoom(zoom + 0.1) },
        // also catch ⌘+ on layouts where + needs Shift
        { label: 'Text größer', accelerator: 'CommandOrControl+Plus', click: () => setZoom(zoom + 0.1), visible: false },
        { label: 'Text kleiner', accelerator: 'CommandOrControl+-', click: () => setZoom(zoom - 0.1) },
        { label: 'Originalgröße', accelerator: 'CommandOrControl+0', click: () => setZoom(1) },
        { type: 'separator' },
        { label: 'Erscheinungsbild: System', click: () => sendTheme('system') },
        { label: 'Erscheinungsbild: Hell', click: () => sendTheme('light') },
        { label: 'Erscheinungsbild: Dunkel', click: () => sendTheme('dark') },
        { type: 'separator' },
        { role: 'toggleDevTools' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

// ---- updates ----------------------------------------------------------------------

/** Signed release builds update themselves from GitHub Releases (see package.json "publish"). */
async function checkForUpdates() {
  try {
    const { default: updater } = await import('electron-updater')
    updater.autoUpdater.checkForUpdatesAndNotify().catch(() => {})
  } catch {
    // no updater in this build
  }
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
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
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
  const saved0 = await readJson<{ zoom?: number; tools?: Partial<ToolSettings>; language?: Language }>(settingsFile, {})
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
  if (app.isPackaged) checkForUpdates()

  buildMenu()
  const opened = repo as Repo | null
  createWindow(opened ? `${opened.info.name} — Gitwerk` : 'Gitwerk')

  app.on('activate', () => {
    if (!win) createWindow(repo ? `${repo.info.name} — Gitwerk` : 'Gitwerk')
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

start()
