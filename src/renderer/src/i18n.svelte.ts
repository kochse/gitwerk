import type { Language } from '../../shared/types'
import { setLocale, t as translate } from '../../shared/i18n'
import { api } from './api'

/** The UI language; reading it in t() makes every translated text update when it changes. */
const KEY = 'gitwerk.lang'
const stored = localStorage.getItem(KEY)
export const lang = $state<{ value: Language }>({ value: stored === 'en' ? 'en' : 'de' })
setLocale(lang.value)
document.documentElement.lang = lang.value

export function t(de: string, vars?: Record<string, string | number>): string {
  void lang.value
  return translate(de, vars)
}

export function setLanguage(l: Language) {
  lang.value = l === 'en' ? 'en' : 'de'
  setLocale(lang.value)
  localStorage.setItem(KEY, lang.value)
  document.documentElement.lang = lang.value
  api.setLanguage(lang.value)
}

// The main process (menus, git messages) keeps its own copy; bring it in line on start.
api.setLanguage(lang.value)
