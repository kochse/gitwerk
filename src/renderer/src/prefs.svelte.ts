import { tr } from './i18n.svelte'
/** Window settings kept in localStorage, shared by the settings dialog, the diff and the auto-fetch timer. */

export const DIFF_SIZE_MIN = 10
export const DIFF_SIZE_MAX = 24
export const FETCH_MINUTES = [1, 5, 15, 30, 60] as const

const KEYS = {
  autoFetch: 'gitwerk.autoFetch',
  fetchMinutes: 'gitwerk.autoFetchMinutes',
  diffSize: 'gitwerk.diffFontSize',
  diffSplit: 'gitwerk.diffSplit',
  wordDiff: 'gitwerk.wordDiff',
  pullMode: 'gitwerk.pullMode',
  notify: 'gitwerk.notify',
} as const

export type PullPref = 'ff' | 'rebase' | 'merge'

function num(key: string, fallback: number, ok: (n: number) => boolean): number {
  const n = Number(localStorage.getItem(key))
  return localStorage.getItem(key) !== null && ok(n) ? n : fallback
}

export const prefs = $state({
  autoFetch: localStorage.getItem(KEYS.autoFetch) !== '0',
  fetchMinutes: num(KEYS.fetchMinutes, 5, (n) => (FETCH_MINUTES as readonly number[]).includes(n)),
  diffSize: num(KEYS.diffSize, 13, (n) => n >= DIFF_SIZE_MIN && n <= DIFF_SIZE_MAX),
  diffSplit: localStorage.getItem(KEYS.diffSplit) === '1',
  /** highlight the changed words inside changed lines */
  wordDiff: localStorage.getItem(KEYS.wordDiff) !== '0',
  /** what the Pull button does */
  pullMode: (['ff', 'rebase', 'merge'].includes(localStorage.getItem(KEYS.pullMode) ?? '') ? localStorage.getItem(KEYS.pullMode) : 'ff') as PullPref,
  /** system notifications while the window is in the background */
  notify: localStorage.getItem(KEYS.notify) !== '0',
})

export function setPref<K extends keyof typeof prefs>(key: K, value: (typeof prefs)[K]) {
  prefs[key] = value
  localStorage.setItem(KEYS[key], typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
}

export function changeDiffSize(delta: number) {
  setPref('diffSize', Math.min(DIFF_SIZE_MAX, Math.max(DIFF_SIZE_MIN, prefs.diffSize + delta)))
}

/** "jede Minute", "alle 5 Minuten", "jede Stunde" */
export const every = (n: number) => (n === 1 ? tr('jede Minute') : n === 60 ? tr('jede Stunde') : tr('alle {n} Minuten', { n }))
