import { tr } from './i18n.svelte'
import type { ShipCommand, ShipState } from '../../shared/types'

/** Name of a Claude Code command in the UI (follows the UI language). */
export const shipLabel = (c: ShipCommand | undefined) =>
  c === 'steward' ? '/steward' : c === 'fixci' ? tr('CI reparieren') : c === 'resolve' ? tr('Konflikte lösen') : '/ship'

/** Short word for how a run stands: running, done, stopped, error. */
export function shipOutcome(s: ShipState): string {
  if (s.running) return tr('läuft')
  if (s.outcome === 'success') return tr('fertig')
  if (s.outcome === 'stopped') return s.interrupted ? tr('abgebrochen (Gitwerk beendet)') : tr('abgebrochen')
  return tr('Fehler')
}
