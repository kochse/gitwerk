import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell } from 'electron'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { Repo, type Snap } from './git'
import { generateCommitMessage, setStoredKey } from './ai'
import { CHANNEL, type GitMethod, type ThemeMode } from '../shared/rpc'
import type { DiffSource, FileChange, PatchMode, ResetMode, Result } from '../shared/types'

let win: BrowserWindow | null = null
let repo: Repo | null = null
let watcher: FSWatcher | null = null
let changeTimer: ReturnType<typeof setTimeout> | null = null

const dataDir = app.getPath('userData')
const recentFile = join(dataDir, 'recent.json')
const settingsFile = join(dataDir, 'settings.json')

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

function cleanError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/^fatal: /gm, '').replace(/^error: /gm, '').trim() || 'Unbekannter Fehler'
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
  undoStack = []
  await watcher?.close()
  watcher = null
  repo = next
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
  const r = await Repo.open(path)
  await setRepo(r)
  return r.info
}

// ---- RPC handlers ------------------------------------------------------------

type Handler = (...args: any[]) => Promise<unknown>

const handlers: Record<Exclude<GitMethod, 'confirm'>, Handler> = {
  openDialog: async () => {
    const dir = await chooseFolder()
    return dir ? openPath(dir) : null
  },
  open: (path: string) => openPath(path),
  clone: async (url: string) => {
    const u = arg(url, 'URL')
    const dir = await chooseFolder()
    if (!dir) return null
    const r = await Repo.clone(u, dir)
    await setRepo(r)
    return r.info
  },
  recent: () => loadRecent(),
  current: async () => repo?.info ?? null,
  close: async () => (await setRepo(null), null),

  status: async () => ({ ...(await needRepo().status()), undo: undoStack.at(-1)?.label ?? null }),
  log: (o: { all: boolean; limit: number }) => needRepo().log(!!o.all, Math.min(Number(o.limit) || 5000, 20000)),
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
  commit: (msg: string, amend: boolean) => {
    if (!String(msg ?? '').trim()) throw new Error('Die Commit-Nachricht ist leer.')
    return record(amend ? 'Amend' : 'Commit', async (r, before) => {
      await r.commit(msg, !!amend)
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

  merge: (name: string) => record('Merge', async (r, before) => (await r.merge(arg(name, 'Branch')), moveBack(r, before))),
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
  mergeInto: (source: string, target: string) =>
    record('Merge', async (r, before) => {
      const t = arg(target, 'Branch')
      const old = await r.refSha(`refs/heads/${t}`)
      await r.mergeInto(arg(source, 'Branch'), t)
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

  fetch: async () => (await needRepo().fetch(), null),
  pull: async () => (await needRepo().pull(), null),
  push: async () => (await needRepo().push(), null),
  stash: async (msg: string) => (await needRepo().stash(String(msg ?? '')), null),
  stashApply: async (i: number, pop: boolean) => (await needRepo().stashApply(Number(i), !!pop), null),
  stashDrop: async (i: number) => (await needRepo().stashDrop(Number(i)), null),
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
    return { ok: false, error: cleanError(e) }
  }
})

// ---- menu ----------------------------------------------------------------------

const sendTheme = (mode: ThemeMode) => win?.webContents.send(CHANNEL.theme, mode)

function buildMenu() {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'Bearbeiten',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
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
  zoom = (await readJson<{ zoom?: number }>(settingsFile, {})).zoom ?? 1

  // A repository can be passed on the command line or via GITWERK_OPEN;
  // otherwise the most recently opened one is reopened. If it no longer
  // exists the start page is shown.
  const cliArgs = process.argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith('-'))
  const startPath = process.env.GITWERK_OPEN || cliArgs[0] || (await loadRecent())[0]
  if (startPath) await openPath(startPath).catch(() => {})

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
