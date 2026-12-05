import type { GitApi, LocalChecksRun, RemoteProgress, ShipState } from './types'

/** Methods of GitApi that are carried out in the Electron main process. */
export type GitMethod = Exclude<keyof GitApi, 'onChanged' | 'onProgress' | 'onCommand' | 'onShip' | 'onLocalChecks' | 'platform' | 'pathOf'>

export type ThemeMode = 'system' | 'light' | 'dark'

/** IPC channels between the main process and the window. */
export const CHANNEL = {
  /** renderer → main: (method, args) → Result */
  invoke: 'gitwerk:invoke',
  /** main → renderer: the repository changed on disk */
  changed: 'gitwerk:changed',
  /** main → renderer: theme chosen in the Darstellung menu */
  theme: 'gitwerk:theme',
  /** main → renderer: progress of a network command (null when done) */
  progress: 'gitwerk:progress',
  /** main → renderer: a menu command the window carries out (e.g. "settings") */
  command: 'gitwerk:command',
  /** main → renderer: a Claude Code /ship run changed */
  ship: 'gitwerk:ship',
  /** main → renderer: a local checks run changed */
  localChecks: 'gitwerk:local-checks',
} as const

/** What the preload script exposes as window.gitwerk. */
export interface Bridge {
  invoke(method: GitMethod, args: unknown[]): Promise<unknown>
  onChanged(cb: () => void): () => void
  onTheme(cb: (mode: ThemeMode) => void): () => void
  onProgress(cb: (p: RemoteProgress) => void): () => void
  onCommand(cb: (name: string) => void): () => void
  onShip(cb: (s: ShipState) => void): () => void
  onLocalChecks(cb: (r: LocalChecksRun) => void): () => void
  platform: string
  /** file system path of a dropped file or folder ('' if it has none) */
  pathOf(file: File): string
}
