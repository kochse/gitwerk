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
  density: 'gitwerk.density',
  accent: 'gitwerk.accent',
  checksBeforePush: 'gitwerk.checksBeforePush'
} as const

export const ACCENTS = ['blue', 'purple', 'pink', 'red', 'orange', 'green', 'teal', 'graphite'] as const
export type Accent = (typeof ACCENTS)[number]
export type Density = 'comfortable' | 'compact'
const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
  const v = localStorage.getItem(key) as T | null
  return v && allowed.includes(v) ? v : fallback
}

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
  pullMode: (['ff', 'rebase', 'merge'].includes(localStorage.getItem(KEYS.pullMode) ?? '')
    ? localStorage.getItem(KEYS.pullMode)
    : 'ff') as PullPref,
  /** system notifications while the window is in the background */
  notify: localStorage.getItem(KEYS.notify) !== '0',
  /** row height in the history and lists */
  density: pick<Density>(KEYS.density, ['comfortable', 'compact'], 'comfortable'),
  /** accent color for buttons, selection and focus */
  accent: pick<Accent>(KEYS.accent, ACCENTS, 'blue'),
  /** run the local checks (.gitwerk/checks.json) before every push */
  checksBeforePush: localStorage.getItem(KEYS.checksBeforePush) === '1'
})

/** Puts density and accent on <html> so the CSS can follow them. */
function applyLook() {
  const el = document.documentElement
  el.dataset.density = prefs.density
  el.dataset.accent = prefs.accent
}
applyLook()

export function setPref<K extends keyof typeof prefs>(key: K, value: (typeof prefs)[K]) {
  prefs[key] = value
  localStorage.setItem(KEYS[key], typeof value === 'boolean' ? (value ? '1' : '0') : String(value))
  if (key === 'density' || key === 'accent') applyLook()
}

export function changeDiffSize(delta: number) {
  setPref('diffSize', Math.min(DIFF_SIZE_MAX, Math.max(DIFF_SIZE_MIN, prefs.diffSize + delta)))
}

/** "jede Minute", "alle 5 Minuten", "jede Stunde" */
export const every = (n: number) => (n === 1 ? tr('jede Minute') : n === 60 ? tr('jede Stunde') : tr('alle {n} Minuten', { n }))
