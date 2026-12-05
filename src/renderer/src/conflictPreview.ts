// Conflict preview before merge, rebase and cherry-pick: asks the main process for a dry run
// with `git merge-tree` and only interrupts when conflicts are expected.
import type { ConflictPreview, ConflictPreviewOp } from '../../shared/types'
import { api } from './api'
import { tr } from './i18n.svelte'
import { toast } from './notify.svelte'

const MAX_LISTED = 8

/** null if no preview is possible (Git too old, error). */
export async function previewConflicts(op: ConflictPreviewOp, source: string, target?: string): Promise<ConflictPreview | null> {
  const r = await api.conflictPreview(op, source, target)
  return r.ok ? r.data : null
}

/** „Wird in 3 Dateien Konflikte haben: a, b, c“ or „konfliktfrei“. */
export function describePreview(p: ConflictPreview): string {
  if (!p.files.length) return tr('Konfliktfrei – keine Datei wird kollidieren.')
  const shown = p.files.slice(0, MAX_LISTED).join(', ')
  const more = p.files.length > MAX_LISTED ? tr(' und {n} weitere', { n: p.files.length - MAX_LISTED }) : ''
  const head =
    p.files.length === 1
      ? tr('Wird in 1 Datei Konflikte haben: {files}', { files: shown + more })
      : tr('Wird in {n} Dateien Konflikte haben: {files}', { n: p.files.length, files: shown + more })
  const parts = [head]
  if (p.stoppedAt)
    parts.push(
      tr('Der Rebase hält bei Commit {short} „{subject}“ an.', { short: p.stoppedAt.hash.slice(0, 7), subject: p.stoppedAt.subject })
    )
  if (p.approximate) parts.push(tr('Näherung über Merge-Base und Spitze – einzelne Commits können anders ausgehen.'))
  return parts.join('\n')
}

/**
 * Checks before the operation starts. Without expected conflicts (or without a preview) it
 * returns true right away; otherwise the user decides in a dialog.
 */
export async function confirmConflicts(
  op: ConflictPreviewOp,
  source: string,
  target: string | undefined,
  okLabel: string
): Promise<boolean> {
  const p = await previewConflicts(op, source, target)
  if (!p || !p.files.length) return true
  return api.confirm(tr('Konflikte erwartet'), describePreview(p), okLabel)
}

/** For the branch context menu: shows the result as a toast. */
export async function showConflictCheck(branch: string, current: string): Promise<void> {
  const p = await previewConflicts('merge', branch)
  if (!p) return toast(tr('Die Konflikt-Vorschau braucht Git 2.38 oder neuer.'))
  toast(`${branch} → ${current}: ${describePreview(p)}`, !p.files.length)
}
