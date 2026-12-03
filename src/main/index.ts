import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { Repo } from './git'
import type { DiffSource, FileChange, Result } from '../shared/types'


let win: BrowserWindow | null = null
let repo: Repo | null = null
let watcher: FSWatcher | null = null
let changeTimer: NodeJS.Timeout | null = null

const recentFile = () => join(app.getPath('userData'), 'recent.json')
const settingsFile = () => join(app.getPath('userData'), 'settings.json')

// App-wide text size (Chromium zoom level: 0 = 100 %, each step ≈ 20 %)
const ZOOM_MIN = -3
const ZOOM_MAX = 5
let zoomLevel = 0

async function loadSettings(): Promise<void> {
  try {
    const s = JSON.parse(await readFile(settingsFile(), 'utf8'))
    if (typeof s.zoomLevel === 'number') zoomLevel = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s.zoomLevel))
  } catch {
    // no settings yet
  }
}

function setZoom(level: number) {
  zoomLevel = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, level))
  win?.webContents.setZoomLevel(zoomLevel)
  writeFile(settingsFile(), JSON.stringify({ zoomLevel })).catch(() => {})
}

function buildMenu() {
  const isMac = process.platform === 'darwin'
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'Darstellung',
      submenu: [
        { label: 'Text größer', accelerator: 'CmdOrCtrl+=', click: () => setZoom(zoomLevel + 0.5) },
        { label: 'Text größer', accelerator: 'CmdOrCtrl+Plus', click: () => setZoom(zoomLevel + 0.5), visible: false, acceleratorWorksWhenHidden: true },
        { label: 'Text kleiner', accelerator: 'CmdOrCtrl+-', click: () => setZoom(zoomLevel - 0.5) },
        { label: 'Originalgröße', accelerator: 'CmdOrCtrl+0', click: () => setZoom(0) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

async function loadRecent(): Promise<string[]> {
  try {
    return JSON.parse(await readFile(recentFile(), 'utf8'))
  } catch {
    return []
  }
}

async function addRecent(path: string): Promise<void> {
  const list = [path, ...(await loadRecent()).filter((p) => p !== path)].slice(0, 10)
  await writeFile(recentFile(), JSON.stringify(list))
}

function cleanError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.replace(/^fatal: /gm, '').replace(/^error: /gm, '').trim() || 'Unbekannter Fehler'
}

/** Rejects user input that git would read as an option. */
function arg(value: string, what: string): string {
  const v = value.trim()
  if (!v || v.startsWith('-')) throw new Error(`Ungültiger ${what}: "${value}"`)
  return v
}

function needRepo(): Repo {
  if (!repo) throw new Error('Kein Repository geöffnet.')
  return repo
}

function handle<A extends unknown[], T>(channel: string, fn: (...args: A) => Promise<T>) {
  ipcMain.handle(channel, async (_e, ...args): Promise<Result<T>> => {
    try {
      return { ok: true, data: await fn(...(args as A)) }
    } catch (e) {
      return { ok: false, error: cleanError(e) }
    }
  })
}

function notifyChanged() {
  if (changeTimer) clearTimeout(changeTimer)
  changeTimer = setTimeout(() => win?.webContents.send('repo:changed'), 250)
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
    }
  })
  watcher.on('all', notifyChanged)
  watcher.on('error', () => {})
}

async function openPath(path: string) {
  const r = await Repo.open(path)
  await setRepo(r)
  return r.info
}

function registerIpc() {
  handle('repo:openDialog', async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: 'Repository öffnen',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    return openPath(res.filePaths[0])
  })
  handle('repo:open', (path: string) => openPath(path))
  handle('repo:clone', async (url: string) => {
    const u = arg(url, 'URL')
    const res = await dialog.showOpenDialog(win!, {
      title: 'Zielordner für den Klon wählen',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    const r = await Repo.clone(u, res.filePaths[0])
    await setRepo(r)
    return r.info
  })
  handle('repo:recent', () => loadRecent())
  handle('repo:current', async () => repo?.info ?? null)
  handle('repo:close', async () => {
    await setRepo(null)
    return null
  })

  handle('git:status', () => needRepo().status())
  handle('git:log', (o: { all: boolean; limit: number }) => needRepo().log(o.all, Math.min(o.limit, 20000)))
  handle('git:refs', () => needRepo().refs())
  handle('git:diff', (src: DiffSource) => needRepo().diff(src))
  handle('git:commitDetails', (hash: string) => needRepo().commitDetails(arg(hash, 'Commit')))
  handle('git:stage', async (paths: string[]) => (await needRepo().stage(paths), null))
  handle('git:unstage', async (paths: string[]) => (await needRepo().unstage(paths), null))
  handle('git:discard', async (f: FileChange) => (await needRepo().discard(f), null))
  handle('git:commit', async (msg: string, amend: boolean) => {
    if (!msg.trim()) throw new Error('Die Commit-Nachricht ist leer.')
    await needRepo().commit(msg, amend)
    return null
  })
  handle('git:lastMessage', () => needRepo().lastMessage())
  handle('git:checkout', async (name: string, remote: boolean) => (await needRepo().checkout(arg(name, 'Branch'), remote), null))
  handle('git:createBranch', async (name: string, co: boolean) => (await needRepo().createBranch(arg(name, 'Branch-Name'), co), null))
  handle('git:deleteBranch', async (name: string) => (await needRepo().deleteBranch(arg(name, 'Branch')), null))
  handle('git:merge', (name: string) => needRepo().merge(arg(name, 'Branch')))
  handle('git:fetch', async () => (await needRepo().fetch(), null))
  handle('git:pull', async () => (await needRepo().pull(), null))
  handle('git:push', async () => (await needRepo().push(), null))
  handle('git:stash', async (msg: string) => (await needRepo().stash(msg), null))
  handle('git:stashApply', async (i: number, pop: boolean) => (await needRepo().stashApply(Number(i), !!pop), null))
  handle('git:stashDrop', async (i: number) => (await needRepo().stashDrop(Number(i)), null))

  ipcMain.handle('ui:confirm', async (_e, message: string, detail: string, okLabel: string) => {
    const r = await dialog.showMessageBox(win!, {
      type: 'warning',
      message,
      detail,
      buttons: [okLabel, 'Abbrechen'],
      defaultId: 1,
      cancelId: 1
    })
    return r.response === 0
  })
}

function createWindow() {
  const isMac = process.platform === 'darwin'
  win = new BrowserWindow({
    width: 1440,
    height: 880,
    minWidth: 980,
    minHeight: 600,
    title: 'Gitwerk',
    backgroundColor: '#0f1115',
    show: false,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 14, y: 15 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.webContents.on('did-finish-load', () => win?.webContents.setZoomLevel(zoomLevel))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  win.on('closed', () => (win = null))
}

app.whenReady().then(async () => {
  registerIpc()
  await loadSettings()
  buildMenu()
  // A repository can be passed on the command line or via GITWERK_OPEN.
  const startPath = process.env.GITWERK_OPEN || process.argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-'))
  if (startPath) await openPath(startPath).catch(() => {})
  createWindow()
  const shot = process.env.GITWERK_SCREENSHOT
  if (shot) {
    win!.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        // Optional UI steps before the capture (used for automated checks).
        if (process.env.GITWERK_SCREENSHOT_JS) {
          await win!.webContents.executeJavaScript(process.env.GITWERK_SCREENSHOT_JS)
          await new Promise((r) => setTimeout(r, 1200))
        }
        const img = await win!.webContents.capturePage()
        await writeFile(shot, img.toPNG())
        app.quit()
      }, Number(process.env.GITWERK_SCREENSHOT_DELAY ?? 2500))
    )
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
