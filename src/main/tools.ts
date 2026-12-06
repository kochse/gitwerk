import { shell } from 'electron'
import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EditorChoice, TerminalChoice, ToolSettings } from '../shared/types'
import { tr } from '../shared/i18n'

/** Editor command-line tools and, on macOS, the app to fall back to when the tool is not installed. */
const EDITORS: Record<Exclude<EditorChoice, 'system' | 'custom'>, { cli: string; app: string }> = {
  vscode: { cli: 'code', app: 'Visual Studio Code' },
  cursor: { cli: 'cursor', app: 'Cursor' },
  zed: { cli: 'zed', app: 'Zed' },
  sublime: { cli: 'subl', app: 'Sublime Text' },
  webstorm: { cli: 'webstorm', app: 'WebStorm' },
  idea: { cli: 'idea', app: 'IntelliJ IDEA' }
}

const MAC_TERMINALS: Partial<Record<TerminalChoice, string>> = {
  terminal: 'Terminal',
  iterm: 'iTerm',
  warp: 'Warp',
  ghostty: 'Ghostty'
}

export const DEFAULT_TOOLS: ToolSettings = { editor: 'vscode', editorCommand: '', terminal: 'auto', terminalCommand: '' }

export function cleanTools(t: Partial<ToolSettings> | undefined): ToolSettings {
  const editor = t?.editor && (t.editor === 'system' || t.editor === 'custom' || t.editor in EDITORS) ? t.editor : DEFAULT_TOOLS.editor
  const terminals: TerminalChoice[] = ['auto', 'terminal', 'iterm', 'warp', 'ghostty', 'wt', 'powershell', 'cmd', 'custom']
  const terminal = t?.terminal && terminals.includes(t.terminal) ? t.terminal : 'auto'
  return {
    editor,
    editorCommand: String(t?.editorCommand ?? '').trim(),
    terminal,
    terminalCommand: String(t?.terminalCommand ?? '').trim()
  }
}

/** Splits a command line typed in the settings into program and arguments ("…" groups words). */
export function splitCommand(cmd: string): string[] {
  const out: string[] = []
  for (const m of cmd.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3])
  return out
}

/** Starts a program detached from Gitwerk; rejects if it cannot be started (e.g. not installed). */
function launch(cmd: string, args: string[], cwd?: string): Promise<void> {
  return new Promise((done, fail) => {
    // Windows: editor tools are .cmd scripts that need a shell; quote arguments with spaces then
    const useShell = process.platform === 'win32' && !/\.exe$/i.test(cmd)
    const a = useShell ? args.map((x) => (/[\s&()^]/.test(x) ? `"${x}"` : x)) : args
    const child = spawn(cmd, a, { cwd, detached: true, stdio: 'ignore', shell: useShell })
    child.once('error', fail)
    child.once('spawn', () => {
      child.unref()
      done()
    })
  })
}

/** Opens a file or the repository folder in the chosen editor. */
export async function openInEditor(t: ToolSettings, target: string, root: string): Promise<void> {
  if (t.editor === 'system') {
    const err = await shell.openPath(target)
    if (err) throw new Error(err)
    return
  }
  if (t.editor === 'custom') {
    const [cmd, ...args] = splitCommand(t.editorCommand)
    if (!cmd) throw new Error(tr('Kein Editor-Befehl eingestellt (Einstellungen → Werkzeuge).'))
    return launch(cmd, [...args, target], root).catch(() => {
      throw new Error(tr('Der Editor „{cmd}“ ließ sich nicht starten.', { cmd }))
    })
  }
  const e = EDITORS[t.editor]
  try {
    // open the repository as a project and the file in it
    await launch(e.cli, target === root ? [root] : [root, target], root)
  } catch {
    if (process.platform === 'darwin') return launch('open', ['-a', e.app, target])
    throw new Error(
      tr('„{cli}“ wurde nicht gefunden. Ist {app} installiert und der Befehl „{cli2}“ eingerichtet?', {
        cli: e.cli,
        app: e.app,
        cli2: e.cli
      })
    )
  }
}

/** Quotes a word for a POSIX shell. */
const shQuote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

/**
 * macOS terminals cannot be told what to run with `open -a`, but they all run a `.command`
 * script: write one that changes into the folder and runs the command.
 */
function commandScript(dir: string, command: string[]): string {
  const folder = join(tmpdir(), 'gitwerk-terminal')
  mkdirSync(folder, { recursive: true })
  const file = join(folder, `${command[0].replace(/\W/g, '') || 'run'}-${Date.now()}.command`)
  writeFileSync(file, `#!/bin/sh\ncd ${shQuote(dir)} || exit 1\nrm -f ${shQuote(file)}\nexec ${command.map(shQuote).join(' ')}\n`)
  chmodSync(file, 0o755)
  return file
}

/**
 * Opens a terminal in the repository folder; with `command` (e.g. `claude --resume <id>`)
 * the terminal runs it there. With a custom terminal command the words are appended.
 */
export async function openTerminal(t: ToolSettings, dir: string, command?: string[]): Promise<void> {
  const run = command?.length ? command : null
  if (t.terminal === 'custom') {
    const [cmd, ...args] = splitCommand(t.terminalCommand)
    if (!cmd) throw new Error(tr('Kein Terminal-Befehl eingestellt (Einstellungen → Werkzeuge).'))
    return launch(cmd, [...args, ...(run ?? [])], dir).catch(() => {
      throw new Error(tr('Das Terminal „{cmd}“ ließ sich nicht starten.', { cmd }))
    })
  }
  if (process.platform === 'darwin') {
    const app = MAC_TERMINALS[t.terminal] ?? 'Terminal'
    return launch('open', ['-a', app, run ? commandScript(dir, run) : dir])
  }
  if (process.platform === 'win32') {
    const line = run ? run.map((x) => (/[\s&()^]/.test(x) ? `"${x}"` : x)).join(' ') : ''
    const cmdExe = run ? ['cmd.exe', '/k', line] : ['cmd.exe']
    const ps = run ? ['powershell.exe', '-NoExit', '-Command', line] : ['powershell.exe']
    if (t.terminal === 'cmd') return launch('cmd.exe', ['/c', 'start', '""', '/D', dir, ...cmdExe], dir)
    if (t.terminal === 'powershell') return launch('cmd.exe', ['/c', 'start', '""', '/D', dir, ...ps], dir)
    // Windows Terminal, else PowerShell
    return launch('wt.exe', ['-d', dir, ...(run ? ['cmd.exe', '/k', line] : [])], dir).catch(() =>
      launch('cmd.exe', ['/c', 'start', '""', '/D', dir, ...ps], dir)
    )
  }
  // Linux: the usual terminal emulators, the first that starts wins
  const r = run ?? []
  const tries: [string, string[]][] = [
    ['x-terminal-emulator', run ? ['-e', ...r] : []],
    ['gnome-terminal', [`--working-directory=${dir}`, ...(run ? ['--', ...r] : [])]],
    ['konsole', ['--workdir', dir, ...(run ? ['-e', ...r] : [])]],
    ['xfce4-terminal', [`--working-directory=${dir}`, ...(run ? ['-x', ...r] : [])]],
    ['kitty', ['--directory', dir, ...r]],
    ['alacritty', ['--working-directory', dir, ...(run ? ['-e', ...r] : [])]],
    ['xterm', run ? ['-e', ...r] : []]
  ]
  for (const [cmd, args] of tries) {
    try {
      return await launch(cmd, args, dir)
    } catch {
      // try the next one
    }
  }
  throw new Error(tr('Kein Terminal gefunden. Lege in den Einstellungen unter „Werkzeuge“ einen eigenen Befehl fest.'))
}

/** Shows a file in Finder / Explorer, or opens the folder. */
export async function showInFolder(target: string, isFile: boolean): Promise<void> {
  if (isFile) shell.showItemInFolder(target)
  else {
    const err = await shell.openPath(target)
    if (err) throw new Error(err)
  }
}

/**
 * GUI apps on macOS (and some Linux desktops) start with a minimal PATH, so git cannot
 * find gpg, git-lfs or editor tools installed with Homebrew. Add the usual places.
 */
export function widenPath() {
  if (process.platform === 'win32') return
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', `${process.env.HOME ?? ''}/.local/bin`]
  const have = (process.env.PATH ?? '').split(':').filter(Boolean)
  process.env.PATH = [...have, ...extra.filter((p) => p && !have.includes(p))].join(':')
}
