import type { Commit, Result } from '../../shared/types'
import type { ErrorCode } from '../../shared/errors'
import { tr } from './i18n.svelte'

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
  if (d === 1) return 'gestern'
  if (d < 7) return tr('vor {d} Tagen', { d })
  if (d < 30) return tr('vor {p0} Wo', { p0: Math.round(d / 7) })
  return new Date(ms).toLocaleDateString('de-DE')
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
