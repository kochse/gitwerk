import type { Commit, Result } from '../../shared/types'
import type { ErrorCode } from '../../shared/errors'
import { lang, tr } from './i18n.svelte'

/** An error from the main process, with the way out it allows (see shared/errors). */
export class GitError extends Error {
  constructor(
    message: string,
    readonly code?: ErrorCode,
    readonly detail?: string
  ) {
    super(message)
  }
}

export async function unwrap<T>(p: Promise<Result<T>>): Promise<T> {
  const r = await p
  if (!r.ok) throw new GitError(r.error, r.code, r.detail)
  return r.data
}

export function relTime(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000)
  if (s < 60) return tr('gerade eben')
  const m = Math.round(s / 60)
  if (m < 60) return tr('vor {m} Min', { m })
  const h = Math.round(m / 60)
  if (h < 24) return tr('vor {h} Std', { h })
  const d = Math.round(h / 24)
  if (d === 1) return tr('gestern')
  if (d < 7) return tr('vor {d} Tagen', { d })
  if (d < 30) return tr('vor {p0} Wo', { p0: Math.round(d / 7) })
  return new Date(ms).toLocaleDateString(locale())
}

/** Short age for lists: "5 Min.", "3 Std.", "2 T.", "3 Wo.", "4 Mon.", "2 J." (ms since epoch). */
export function shortAge(ms: number): string {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000))
  if (m < 1) return tr('jetzt')
  if (m < 60) return tr('{n} Min.', { n: m })
  const h = Math.round(m / 60)
  if (h < 24) return tr('{n} Std.', { n: h })
  const d = Math.round(h / 24)
  if (d < 7) return tr('{n} T.', { n: d })
  if (d < 30) return tr('{n} Wo.', { n: Math.round(d / 7) })
  if (d < 365) return tr('{n} Mon.', { n: Math.round(d / 30) })
  return tr('{n} J.', { n: Math.round(d / 365) })
}

const locale = () => (lang.value === 'en' ? 'en-US' : 'de-DE')

/** Date and time for tooltips, in the UI language. */
export const fullDate = (ms: number) => new Date(ms).toLocaleString(locale())

const startOfDay = (ms: number) => {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}
/** Day key for separators in the history (local midnight). */
export const dayKey = startOfDay

/** "Heute", "Gestern", the weekday within the last week, else the date. */
export function dayLabel(ms: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000)
  if (days <= 0) return tr('Heute')
  if (days === 1) return tr('Gestern')
  const d = new Date(ms)
  if (days < 7) return d.toLocaleDateString(locale(), { weekday: 'long' })
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** Up to two initials of a name ("Ada Lovelace" → "AL", "octocat" → "O"). */
export function initials(name: string): string {
  const parts = name
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean)
  if (parts.length === 0) return '?'
  const first = [...parts[0]][0] ?? '?'
  const last = parts.length > 1 ? ([...parts[parts.length - 1]][0] ?? '') : ''
  return (first + last).toUpperCase()
}

/** A stable lane color index (0–7) for a person, from their email or name. */
export function personColor(key: string): number {
  let h = 0
  for (const ch of key.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % 8
}

export function splitPath(p: string): { dir: string; base: string } {
  const i = p.lastIndexOf('/')
  return i === -1 ? { dir: '', base: p } : { dir: p.slice(0, i + 1), base: p.slice(i + 1) }
}

/** Search in the history: message, author, refs or the start of the SHA. */
export function matchesCommit(c: Commit, query: string): boolean {
  const q = query.trim().toLowerCase()
  return (
    !q ||
    c.subject.toLowerCase().includes(q) ||
    c.author.toLowerCase().includes(q) ||
    c.hash.startsWith(q) ||
    c.refs.some((r) => r.toLowerCase().includes(q))
  )
}
