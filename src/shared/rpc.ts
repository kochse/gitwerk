import type { GitApi } from './types'

/** Methods of GitApi that are carried out in the Electron main process. */
export type GitMethod = Exclude<keyof GitApi, 'onChanged' | 'platform'>

export type ThemeMode = 'system' | 'light' | 'dark'

/** IPC channels between the main process and the window. */
export const CHANNEL = {
  /** renderer → main: (method, args) → Result */
  invoke: 'gitwerk:invoke',
  /** main → renderer: the repository changed on disk */
  changed: 'gitwerk:changed',
  /** main → renderer: theme chosen in the Darstellung menu */
  theme: 'gitwerk:theme',
} as const

/** What the preload script exposes as window.gitwerk. */
export interface Bridge {
  invoke(method: GitMethod, args: unknown[]): Promise<unknown>
  onChanged(cb: () => void): () => void
  onTheme(cb: (mode: ThemeMode) => void): () => void
  platform: string
}
