/**
 * Helpers for the end-to-end tests: throwaway repositories and a Gitwerk instance
 * that runs against them with its own settings folder.
 *
 * Nothing here touches the user's repositories, global git config or
 * ~/Library/Application Support/Gitwerk:
 * - every repository is created with `git init` in a fresh temp folder,
 * - git runs with a test-only global config (GIT_CONFIG_GLOBAL) and no system config,
 * - the app gets GITWERK_USER_DATA pointing to a temp folder (tabs.json, recent.json, localStorage).
 */
import { _electron as electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

/** One temp folder per test file (worker); created on first use, removed by `cleanup()`. */
let ROOT: string | null = null

function root(): string {
  if (ROOT) return ROOT
  ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'gitwerk-e2e-')))
  writeFileSync(
    join(ROOT, 'gitconfig'),
    [
      '[user]',
      '  name = Test Person',
      '  email = test@example.invalid',
      '[init]',
      '  defaultBranch = main',
      '[commit]',
      '  gpgsign = false',
      '[tag]',
      '  gpgsign = false',
      '[core]',
      '  autocrlf = false',
      '  hooksPath = /dev/null',
      '[advice]',
      '  detachedHead = false',
      ''
    ].join('\n')
  )
  return ROOT
}

/** Environment for git, both in the tests and in the app under test. */
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  // keep the app away from real services and the developer's settings
  for (const k of Object.keys(env)) if (/^(GIT_|ANTHROPIC_|GITHUB_TOKEN|GH_TOKEN|ELECTRON_RENDERER_URL)/.test(k)) delete env[k]
  return {
    ...env,
    GIT_CONFIG_GLOBAL: join(root(), 'gitconfig'),
    // simple-git does not pass GIT_CONFIG_GLOBAL on; the settings dialog reads/writes this file instead
    GITWERK_GIT_CONFIG: join(root(), 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    LANG: 'C',
    LC_ALL: 'C'
  }
}

let counter = 0
/** A new empty folder below the test root. */
export function tempDir(name: string): string {
  const dir = join(root(), `${++counter}-${name}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

export function cleanup() {
  if (process.env.GITWERK_E2E_KEEP === '1' || !ROOT) return
  rmSync(ROOT, { recursive: true, force: true })
  ROOT = null
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8' }).trim()
}

/** Like git(), but returns null instead of throwing (for polling until a state is reached). */
export function gitMaybe(cwd: string, ...args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

export function write(repo: string, file: string, content: string) {
  mkdirSync(dirname(join(repo, file)), { recursive: true })
  writeFileSync(join(repo, file), content)
}

/** Creates a repository with a few commits on `main`. */
export function makeRepo(name: string, setup?: (dir: string) => void): string {
  const dir = join(tempDir(name), name)
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  write(dir, 'README.md', `# ${name}\n`)
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'Erster Commit')
  write(dir, 'app.txt', 'eins\nzwei\ndrei\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'App-Datei hinzugefügt')
  setup?.(dir)
  return dir
}

export interface LaunchOptions {
  /** Settings folder; a fresh one if omitted. Reuse it to test what survives a restart. */
  userData?: string
  /** Repository opened via GITWERK_OPEN (session is ephemeral: no tabs/recent saved). */
  open?: string
  /** Paths returned, in turn, by the "Open folder" dialog. */
  folders?: string[]
}

export interface Gitwerk {
  app: ElectronApplication
  page: Page
  userData: string
  close: () => Promise<void>
}

/**
 * Starts the built app (`out/`, see `npm run build`).
 * The window is shown without taking focus, so it does not steal the keyboard
 * from whoever is working on the machine; GITWERK_E2E_SHOW=1 shows it normally.
 */
export async function launch(opts: LaunchOptions = {}): Promise<Gitwerk> {
  const userData = opts.userData ?? tempDir('userdata')
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(gitEnv())) if (v !== undefined) env[k] = v
  env.GITWERK_USER_DATA = userData
  delete env.GITWERK_OPEN
  delete env.GITWERK_EVAL
  if (opts.open) env.GITWERK_OPEN = opts.open

  const app = await electron.launch({ args: [APP_DIR], cwd: userData, env })
  await app.evaluate(
    ({ BrowserWindow, dialog }, { show, folders }) => {
      if (!show)
        BrowserWindow.prototype.show = function (this: Electron.BrowserWindow) {
          this.showInactive()
        }
      // Dialogs are native and cannot be clicked by Playwright; answer them here.
      const queue = [...folders]
      dialog.showOpenDialog = (async () => {
        const next = queue.shift()
        return next ? { canceled: false, filePaths: [next] } : { canceled: true, filePaths: [] }
      }) as typeof dialog.showOpenDialog
      const g = globalThis as { __gitwerkConfirm?: number[] }
      g.__gitwerkConfirm = []
      // "confirm" dialogs: the first button (the action) unless a test queued another answer
      dialog.showMessageBox = (async () => ({
        response: g.__gitwerkConfirm!.shift() ?? 0,
        checkboxChecked: false
      })) as typeof dialog.showMessageBox
    },
    { show: process.env.GITWERK_E2E_SHOW === '1', folders: opts.folders ?? [] }
  )
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return {
    app,
    page,
    userData,
    close: async () => {
      await app.close().catch(() => {})
    }
  }
}

/** Queues more answers for the "Open folder" dialog of a running app. */
export async function queueFolders(app: ElectronApplication, ...folders: string[]) {
  await app.evaluate(({ dialog }, folders) => {
    const queue = [...folders]
    dialog.showOpenDialog = (async () => {
      const next = queue.shift()
      return next ? { canceled: false, filePaths: [next] } : { canceled: true, filePaths: [] }
    }) as typeof dialog.showOpenDialog
  }, folders)
}

// ---- locators ------------------------------------------------------------------

export const branchChip = (page: Page) => page.locator('.titlebar .crumb-branch')
export const tabs = (page: Page) => page.locator('.rtab')
export const activeTab = (page: Page) => page.locator('.rtab.on .rtab-name')

/** File row in the Changes list; `staged` picks the section. */
export function fileRow(page: Page, path: string, staged: boolean): Locator {
  const action = staged ? 'Unstage' : 'Stage'
  return page.locator('.files .f', { has: page.locator(`[title="${action}"]`) }).filter({ hasText: path.split('/').pop()! })
}

/** Clicks a (possibly hover-only) control inside a row, found by its title. */
export async function hoverClick(row: Locator, title: string) {
  await row.hover()
  await row.locator(`[title="${title}"]`).click()
}

/** The undo button in the title bar */
export const undoButton = (page: Page, name = 'Rückgängig') => page.locator('.titlebar').getByRole('button', { name, exact: true })

export const sidebarBranch = (page: Page, name: string) =>
  page.locator('aside.side .item', { has: page.locator('.label', { hasText: new RegExp(`^${escape(name)}$`) }) })
export const commitRow = (page: Page, subject: string) => page.locator('.crow', { hasText: subject })
export const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text })

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Waits until a repository is shown (history and Changes panel loaded). */
export async function waitForRepo(page: Page, branch = 'main') {
  await expect(branchChip(page)).toContainText(branch)
  await expect(page.locator('.crow').first()).toBeVisible()
}
