import type { LocalCheck, LocalChecksInfo, LocalChecksRun } from '../../shared/types'
import { checksSummary } from '../../shared/localChecks'
import { api } from './api'
import { tr } from './i18n.svelte'
import { toast } from './notify.svelte'
import { prefs } from './prefs.svelte'
import { unwrap } from './util'

/**
 * Local checks of the shown repository: configuration, last run and the panel.
 * The runs themselves live in the main process (src/main/localChecks.ts).
 */
export const checks = $state({
  info: null as LocalChecksInfo | null,
  run: null as LocalChecksRun | null,
  open: false,
  path: null as string | null
})

const waiting: ((r: LocalChecksRun) => void)[] = []

/** Loads configuration and last run when the shown repository changes. */
export async function loadChecks(path: string | null) {
  checks.path = path
  checks.info = null
  checks.run = null
  if (!path) return
  const info = await unwrap(api.localChecksInfo()).catch(() => null)
  if (checks.path !== path || !info) return
  checks.info = info
  checks.run = info.run
}

/** Re-reads the configuration (e.g. after the panel opens). */
export async function reloadChecks() {
  const path = checks.path
  const info = await unwrap(api.localChecksInfo()).catch(() => null)
  if (info && checks.path === path) {
    checks.info = info
    if (info.run) checks.run = info.run
  }
}

/** Updates from the main process (any repository). */
export function onChecksUpdate(r: LocalChecksRun) {
  if (r.path !== checks.path) {
    if (!r.running) toast(`${r.path.split(/[\\/]/).pop()}: ${checksSummary(r)}`, r.outcome === 'success')
    return
  }
  const was = checks.run?.running
  checks.run = r
  if (!r.running) {
    for (const done of waiting.splice(0)) done(r)
    if (was && !checks.open)
      toast(checksSummary(r), r.outcome === 'success', { actions: [{ label: tr('Log'), run: () => (checks.open = true) }] })
  }
}

export async function saveChecks(list: LocalCheck[]): Promise<void> {
  checks.info = await unwrap(api.saveLocalChecks(list))
}

/** Starts a run at HEAD; null when it could not start (the error is shown). */
export async function startChecks(): Promise<LocalChecksRun | null> {
  try {
    checks.run = await unwrap(api.localChecksStart())
    checks.open = true
    return checks.run
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e))
    return null
  }
}

export const stopChecks = () => unwrap(api.localChecksStop()).catch((e) => toast(String(e)))

function untilDone(): Promise<LocalChecksRun> {
  return new Promise((done) => (checks.run && !checks.run.running ? done(checks.run) : waiting.push(done)))
}

/**
 * Runs the checks before a push when that is switched on and the repository has some.
 * Resolves true when the push may go ahead: the checks passed, or they failed and the
 * user still wants to push. A run that already passed at the same commit counts.
 */
export async function checksBeforePush(head: string | null): Promise<boolean> {
  if (!prefs.checksBeforePush || !checks.path) return true
  await reloadChecks()
  if (!checks.info?.checks?.length) return true
  const last = checks.run
  if (head && last && !last.running && last.outcome === 'success' && last.sha === head) return true
  if (!last?.running) {
    const started = await startChecks()
    if (!started)
      return api.confirm(tr('Lokale Checks konnten nicht starten. Trotzdem pushen?'), '', tr('Trotzdem pushen'), tr('Nicht pushen'))
  }
  checks.open = true
  const r = await untilDone()
  if (r.outcome === 'success') return true
  return api.confirm(tr('Lokale Checks nicht bestanden. Trotzdem pushen?'), checksSummary(r), tr('Trotzdem pushen'), tr('Nicht pushen'))
}
