import type { Language } from './types'
import { EN } from './i18n-en'

/**
 * Gitwerk is written in German; English comes from a table keyed by the German text.
 * Placeholders look like {name}. A missing entry falls back to the German text.
 */
let locale: Language = 'de'

export function setLocale(l: Language) {
  locale = l === 'en' ? 'en' : 'de'
}

export const getLocale = () => locale

export function t(de: string, vars?: Record<string, string | number>): string {
  const s = locale === 'en' ? (EN[de] ?? de) : de
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s
}
