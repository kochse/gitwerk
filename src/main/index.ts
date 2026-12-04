import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { globalIdentity, Repo, setGlobalIdentity, type RemoteOpts, type Snap } from './git'
import { generateCommitMessage, getStoredKey, proposeSplit, resolveConflict, setStoredKey, summarize } from './ai'
import * as github from './github'
import { CHANNEL, type GitMethod, type ThemeMode } from '../shared/rpc'
import { buildHunkPatch, itemIds, parsePatch, type FilePatch } from '../shared/patch'
import { explainError } from '../shared/errors'
import type {
  AppSettings,
  DiffSource,
  FileChange,
  GitHubInfo,
  MergeMode,
  PatchMode,
  PullMode,
  PushMode,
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

function setZoom(value: number) {
  zoom = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value)) * 10) / 10
  win?.webContents.setZoomFactor(zoom)
  writeJson(settingsFile, { zoom }).catch(() => {})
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
  const base: GitHubInfo = { ...gh, url: `https://github.com/${gh.owner}/${gh.repo}`, auth: false, pulls: [], current: null, compareUrl: null, checks: null, error: null }
  const [{ branch, head }, status, def] = await Promise.all([r.snap(), r.status(), r.defaultBranch()])
  const defName = def?.replace(/^origin\//, '') ?? null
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
  diff: (src: DiffSource) => needRepo().diff(src),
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
  pushTag: async (name: string, rem?: string) => {
    const r = needRepo()
    await remote(`Tag ${name} pushen`, false, (o) => r.pushTag(arg(name, 'Tag'), rem ? arg(rem, 'Remote') : undefined, o))
    return null
  },
  deleteRemoteTag: async (name: string, rem?: string) => {
    const r = needRepo()
    await remote(`Remote-Tag ${name} löschen`, false, (o) => r.deleteRemoteTag(arg(name, 'Tag'), rem ? arg(rem, 'Remote') : undefined, o))
    return null
  },
  deleteRemoteBranch: async (rem: string, branch: string) => {
    const r = needRepo()
    await remote(`Remote-Branch löschen`, false, (o) => r.deleteRemoteBranch(arg(rem, 'Remote'), arg(branch, 'Branch'), o))
    return null
  },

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
  pull: async (mode?: PullMode) => {
    const m: PullMode = mode === 'rebase' || mode === 'merge' ? mode : 'ff-only'
    const label = m === 'rebase' ? 'Pull (Rebase)' : m === 'merge' ? 'Pull (Merge)' : 'Pull'
    const r = needRepo()
    await remote(label, false, (o) => r.pull(m, o))
    return null
  },
  push: async (mode?: PushMode) => {
    const m: PushMode = mode === 'force-with-lease' || mode === 'tags' ? mode : 'normal'
    const label = m === 'force-with-lease' ? 'Force Push' : m === 'tags' ? 'Tags pushen' : 'Push'
    const r = needRepo()
    await remote(label, false, (o) => r.push(m, o))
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
    const [key, gh, identity] = await Promise.all([getStoredKey().catch(() => null), github.tokenSource(), globalIdentity()])
    return { zoom, aiKey: !!key, githubToken: gh, identity }
  },
  setZoom: async (value: number) => (setZoom(Number(value) || 1), null),
  setGitIdentity: async (name: string, email: string) => (await setGlobalIdentity(String(name ?? ''), String(email ?? '')), null),
  stash: async (msg: string, opts?: { paths?: string[]; stagedOnly?: boolean }) =>
    (await needRepo().stash(String(msg ?? ''), opts ?? {}), null),
  stashApply: async (i: number, pop: boolean) => (await needRepo().stashApply(Number(i), !!pop), null),
  stashDrop: async (i: number) => (await needRepo().stashDrop(Number(i)), null),
  stashDetails: (i: number) => needRepo().stashDetails(Number(i)),
  stashBranch: async (i: number, name: string) => (await needRepo().stashBranch(Number(i), arg(name, 'Branch-Name')), null),

  bisectStart: (bad: string, good: string) => needRepo().bisectStart(arg(bad, 'Commit'), arg(good, 'Commit')),
  bisectMark: (mark: 'good' | 'bad' | 'skip') => {
    if (!['good', 'bad', 'skip'].includes(mark)) throw new Error(`Ungültige Bisect-Markierung: ${mark}`)
    return needRepo().bisectMark(mark)
  },
  bisectReset: async () => (await needRepo().bisectReset(), null),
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
  await app.whenReady()
  // The packaged app gets its icon from build/ via electron-builder; in development set it by hand.
  if (!app.isPackaged && process.platform === 'darwin') app.dock?.setIcon(join(app.getAppPath(), 'build/icon.png'))
  zoom = (await readJson<{ zoom?: number }>(settingsFile, {})).zoom ?? 1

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
