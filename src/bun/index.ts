import { ApplicationMenu, BrowserView, BrowserWindow, Utils } from 'electrobun/main'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { Repo } from './git'
import type { GitwerkRPC, GitMethod } from '../shared/rpc'
import type { DiffSource, FileChange, Result } from '../shared/types'

let win: BrowserWindow | null = null
let repo: Repo | null = null
let watcher: FSWatcher | null = null
let changeTimer: ReturnType<typeof setTimeout> | null = null

const dataDir = Utils.paths.userData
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
  win?.setPageZoom(zoom)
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
  const paths = await Utils.openFileDialog({
    startingFolder: Utils.paths.home,
    canChooseFiles: false,
    canChooseDirectory: true,
    allowsMultipleSelection: false,
  })
  return paths[0] ? paths[0] : null
}

function notifyChanged() {
  if (changeTimer) clearTimeout(changeTimer)
  changeTimer = setTimeout(() => rpc.send.repoChanged({}), 250)
}

async function setRepo(next: Repo | null) {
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

  status: () => needRepo().status(),
  log: (o: { all: boolean; limit: number }) => needRepo().log(!!o.all, Math.min(Number(o.limit) || 5000, 20000)),
  refs: () => needRepo().refs(),
  diff: (src: DiffSource) => needRepo().diff(src),
  commitDetails: (hash: string) => needRepo().commitDetails(arg(hash, 'Commit')),
  stage: async (paths: string[]) => (await needRepo().stage(paths), null),
  unstage: async (paths: string[]) => (await needRepo().unstage(paths), null),
  discard: async (f: FileChange) => (await needRepo().discard(f), null),
  commit: async (msg: string, amend: boolean) => {
    if (!String(msg ?? '').trim()) throw new Error('Die Commit-Nachricht ist leer.')
    await needRepo().commit(msg, !!amend)
    return null
  },
  lastMessage: () => needRepo().lastMessage(),
  checkout: async (name: string, remote: boolean) => (await needRepo().checkout(arg(name, 'Branch'), !!remote), null),
  createBranch: async (name: string, co: boolean) => (await needRepo().createBranch(arg(name, 'Branch-Name'), !!co), null),
  deleteBranch: async (name: string) => (await needRepo().deleteBranch(arg(name, 'Branch')), null),
  merge: (name: string) => needRepo().merge(arg(name, 'Branch')),
  fetch: async () => (await needRepo().fetch(), null),
  pull: async () => (await needRepo().pull(), null),
  push: async () => (await needRepo().push(), null),
  stash: async (msg: string) => (await needRepo().stash(String(msg ?? '')), null),
  stashApply: async (i: number, pop: boolean) => (await needRepo().stashApply(Number(i), !!pop), null),
  stashDrop: async (i: number) => (await needRepo().stashDrop(Number(i)), null),
}

async function confirm(message: string, detail: string, okLabel: string): Promise<boolean> {
  const { response } = await Utils.showMessageBox({
    type: 'warning',
    message,
    detail,
    buttons: [okLabel, 'Abbrechen'],
    defaultId: 1,
    cancelId: 1,
  })
  return response === 0
}

const rpc = BrowserView.defineRPC<GitwerkRPC>({
  // Clone, fetch and push can take a while; dialogs wait for the user.
  maxRequestTime: 15 * 60 * 1000,
  handlers: {
    requests: {
      invoke: async ({ method, args }) => {
        if (method === 'confirm') {
          const [m, d, ok] = args as [string, string, string]
          return confirm(String(m), String(d ?? ''), String(ok ?? 'OK'))
        }
        const fn = handlers[method]
        if (!fn) return { ok: false, error: `Unbekannte Aktion: ${String(method)}` } satisfies Result<never>
        try {
          return { ok: true, data: await fn(...(Array.isArray(args) ? args : [])) }
        } catch (e) {
          return { ok: false, error: cleanError(e) }
        }
      },
    },
    messages: {},
  },
})

// ---- menu ----------------------------------------------------------------------

function buildMenu() {
  ApplicationMenu.setApplicationMenu([
    {
      submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'showAll' }, { type: 'separator' }, { role: 'quit' }],
    },
    {
      label: 'Bearbeiten',
      submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
    },
    {
      label: 'Darstellung',
      submenu: [
        { label: 'Text größer', action: 'zoom-in', accelerator: 'CommandOrControl+=' },
        { label: 'Text kleiner', action: 'zoom-out', accelerator: 'CommandOrControl+-' },
        { label: 'Originalgröße', action: 'zoom-reset', accelerator: 'CommandOrControl+0' },
        { type: 'separator' },
        { role: 'toggleFullScreen' },
      ],
    },
    {
      label: 'Fenster',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }, { type: 'separator' }, { role: 'bringAllToFront' }],
    },
  ])
  ApplicationMenu.on('application-menu-clicked', (event: unknown) => {
    const action = (event as { data?: { action?: string } })?.data?.action
    if (action === 'zoom-in') setZoom(zoom + 0.1)
    else if (action === 'zoom-out') setZoom(zoom - 0.1)
    else if (action === 'zoom-reset') setZoom(1)
  })
}

// ---- start -----------------------------------------------------------------------

zoom = (await readJson<{ zoom?: number }>(settingsFile, {})).zoom ?? 1

// A repository can be passed on the command line or via GITWERK_OPEN;
// otherwise the most recently opened one is reopened. If it no longer
// exists the start page is shown.
const startPath =
  process.env.GITWERK_OPEN || process.argv.slice(2).find((a) => !a.startsWith('-')) || (await loadRecent())[0]
if (startPath) await openPath(startPath).catch(() => {})

buildMenu()

const opened = repo as Repo | null
win = new BrowserWindow({
  title: opened ? `${opened.info.name} — Gitwerk` : 'Gitwerk',
  url: 'views://mainview/index.html',
  rpc,
  titleBarStyle: 'hiddenInset',
  frame: { width: 1440, height: 880, x: 80, y: 60 },
})
win.webview.on('dom-ready', () => {
  if (zoom !== 1) win?.setPageZoom(zoom)
  // Optional UI steps for automated checks.
  if (process.env.GITWERK_EVAL) setTimeout(() => win?.webview.executeJavascript(process.env.GITWERK_EVAL!), 1500)
})
