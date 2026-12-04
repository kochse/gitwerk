import { tr } from './i18n.svelte'
export type ThemeMode = 'system' | 'light' | 'dark'

const KEY = 'gitwerk.theme'
const MODES: ThemeMode[] = ['system', 'light', 'dark']
/** getters, so the labels follow the UI language */
export const THEME_LABEL: Record<ThemeMode, string> = {
  get system() {
    return tr('System')
  },
  get light() {
    return tr('Hell')
  },
  get dark() {
    return tr('Dunkel')
  },
}

function load(): ThemeMode {
  const v = localStorage.getItem(KEY) as ThemeMode | null
  return v && MODES.includes(v) ? v : 'system'
}

export const theme = $state<{ mode: ThemeMode }>({ mode: load() })

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

let onApply: ((mode: ThemeMode) => void) | null = null
/** Called with the mode whenever it is applied (to tell the main process). */
export function onThemeApplied(fn: (mode: ThemeMode) => void) {
  onApply = fn
  fn(theme.mode)
}

/** Sets data-theme on <html>; "system" follows the macOS appearance. */
function apply() {
  onApply?.(theme.mode)
  const dark = theme.mode === 'dark' || (theme.mode === 'system' && darkQuery.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

export function setTheme(mode: ThemeMode) {
  if (!MODES.includes(mode)) return
  theme.mode = mode
  localStorage.setItem(KEY, mode)
  apply()
}

export function cycleTheme() {
  setTheme(MODES[(MODES.indexOf(theme.mode) + 1) % MODES.length])
}

darkQuery.addEventListener('change', () => theme.mode === 'system' && apply())
apply()
