import { tr } from './i18n.ts'
import type { WorktreeStatus } from './types'

/** Why a worktree cannot be removed right now, or null if it can. */
export function removeBlocker(w: Pick<WorktreeStatus, 'current' | 'locked' | 'changes' | 'ship'>): string | null {
  if (w.current) return tr('Das ist der Worktree dieses Tabs.')
  if (w.locked) return tr('Der Worktree ist gesperrt (git worktree lock).')
  if (w.ship?.running) return tr('In diesem Worktree läuft gerade /ship.')
  if (w.changes > 0) return tr('Der Worktree hat {n} uncommittete Änderungen – erst committen oder verwerfen.', { n: w.changes })
  return null
}

/** Short sync state like "↑2 ↓1", "" when in sync or without upstream. */
export function syncLabel(w: Pick<WorktreeStatus, 'ahead' | 'behind'>): string {
  return [w.ahead ? `↑${w.ahead}` : '', w.behind ? `↓${w.behind}` : ''].filter(Boolean).join(' ')
}

/** The current worktree first, then running /ship runs, then by last commit (newest first). */
export function sortWorktrees<T extends Pick<WorktreeStatus, 'current' | 'ship' | 'date' | 'path'>>(list: T[]): T[] {
  const rank = (w: T) => (w.current ? 0 : w.ship?.running ? 1 : 2)
  return [...list].sort((a, b) => rank(a) - rank(b) || (b.date ?? 0) - (a.date ?? 0) || a.path.localeCompare(b.path))
}
