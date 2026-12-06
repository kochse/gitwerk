<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { StatusInfo } from '../../../shared/types'
  import { notify, showLog } from '../notify.svelte'

  interface Props {
    status: StatusInfo | null
    path: string
    folderApp: string
    autoFetch: boolean
    /** e.g. "alle 5 Minuten" */
    fetchEvery: string
    onToggleAutoFetch: () => void
    onShowFolder: () => void
    onGear: (e: MouseEvent) => void
  }
  let { status, path, folderApp, autoFetch, fetchEvery, onToggleAutoFetch, onShowFolder, onGear }: Props = $props()

  /** "…/parent/repo"; the full path is in the tooltip */
  function shortPath(p: string): string {
    const parts = p.split(/[\\/]/).filter(Boolean)
    return parts.length <= 2 ? p : `…/${parts.slice(-2).join('/')}`
  }
</script>

<div class="status">
  <span>⎇ {status?.branch ?? '—'}</span>
  {#if status?.tracking}<span
      >{tr('↑{ahead} ↓{behind} gegenüber {tracking}', { ahead: status.ahead, behind: status.behind, tracking: status.tracking })}</span
    >{/if}
  <button
    class="theme-btn autofetch"
    class:on={autoFetch}
    onclick={onToggleAutoFetch}
    title={tr('Automatischer Fetch {p0} – klicken zum Umschalten', { p0: fetchEvery })}
  >
    <span class="af-dot"></span>{autoFetch ? tr('Auto-Fetch aktiv') : tr('Auto-Fetch aus')}
  </button>
  <div class="spacer"></div>
  <button class="theme-btn path-btn" title={tr('{path}\nKlicken: im {app} zeigen', { path, app: folderApp })} onclick={onShowFolder}
    >{shortPath(path)}</button
  >
  <button
    class="theme-btn bell"
    class:has={notify.unread > 0}
    onclick={() => showLog()}
    title={tr('Meldungen')}
    aria-label={tr('Meldungen')}
  >
    🔔{#if notify.unread > 0}<span class="badge">{notify.unread}</span>{/if}
  </button>
  <button class="theme-btn" onclick={onGear} title={tr('Einstellungen und Darstellung')} aria-label={tr('Einstellungen und Darstellung')}
    >⚙</button
  >
</div>
