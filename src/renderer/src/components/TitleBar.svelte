<script lang="ts">
  import type { Snippet } from 'svelte'
  import { tr } from '../i18n.svelte'
  import type { GitHubInfo, RemoteProgress, StatusInfo } from '../../../shared/types'
  import { initials, personColor } from '../util'
  import ProgressPill from './ProgressPill.svelte'

  interface Props {
    /** the tab strip on the left */
    tabs: Snippet
    isMac: boolean
    status: StatusInfo | null
    gh: GitHubInfo | null
    canCreatePr: boolean
    busy: string | null
    progress: RemoteProgress
    hasRemote: boolean
    changeCount: number
    syncDue: boolean
    syncLabel: string
    identity: { name: string; email: string }
    onOpenUrl: (url: string) => void
    onCreatePr: () => void
    onPalette: () => void
    onCancelRemote: () => void
    onUndo: () => void
    onNewBranch: () => void
    onStash: () => void
    onSync: () => void
    onSyncMenu: (e: MouseEvent) => void
    onMeMenu: (e: MouseEvent) => void
  }
  let {
    tabs,
    isMac,
    status,
    gh,
    canCreatePr,
    busy,
    progress,
    hasRemote,
    changeCount,
    syncDue,
    syncLabel,
    identity,
    onOpenUrl,
    onCreatePr,
    onPalette,
    onCancelRemote,
    onUndo,
    onNewBranch,
    onStash,
    onSync,
    onSyncMenu,
    onMeMenu,
  }: Props = $props()
  const mod = $derived(isMac ? '⌘' : tr('Strg+'))
</script>

<div class="titlebar" class:mac={isMac}>
  {@render tabs()}
  {#if gh?.current}
    {@const pr = gh.current}
    <button class="chip gh-chip" onclick={() => onOpenUrl(pr.url)} title={tr('{title}\nAuf GitHub öffnen', { title: pr.title })}>⇄ #{pr.number}</button>
  {:else if canCreatePr}
    <button class="chip gh-chip" onclick={onCreatePr} title={tr('Pull Request für diesen Branch auf GitHub erstellen')}>{tr('⇄ PR erstellen')}</button>
  {/if}
  {#if gh?.error}<span class="gh-err" title={gh.error}>{tr('GitHub ⚠')}</span>{/if}
  <div class="spacer"></div>
  <button class="cmdbar" onclick={onPalette} title={tr('Befehlspalette ({p0}K)', { p0: mod })}>
    <span class="cmd-ico">⌕</span><span class="cmd-text">{tr('Suchen, Branch wechseln oder Befehl ausführen…')}</span><kbd>{isMac ? '⌘K' : tr('Strg+K')}</kbd>
  </button>
  <div class="spacer"></div>
  {#if busy}<span class="spin" title={busy}></span>{/if}
  <ProgressPill {progress} onCancel={onCancelRemote} />
  <button class="btn icon-only ghost" disabled={!!busy || !status?.undo} onclick={onUndo} aria-label={tr('Rückgängig')}
    title={status?.undo ? tr('Rückgängig: {undo} ({p0}Z)', { undo: status.undo, p0: mod }) : tr('Nichts zum Rückgängigmachen')}>↶</button>
  <button class="btn" disabled={!!busy} onclick={onNewBranch}>{tr('⑂ Branch')}</button>
  <button class="btn" disabled={!!busy || changeCount === 0} onclick={onStash}>{tr('⊟ Stash')}</button>
  <span class="sync" class:due={syncDue}>
    <button class="btn sync-main" disabled={!!busy || !hasRemote} onclick={onSync} title={syncLabel}>
      {tr('⇅ Synchronisieren')}
      {#if status?.ahead}<span class="pill" title={tr('Noch nicht gepusht')}>↑{status.ahead}</span>{/if}
      {#if status?.behind}<span class="pill" title={tr('Auf dem Remote neu')}>↓{status.behind}</span>{/if}
      {#if hasRemote && status?.branch && !status.tracking && !status.detached}<span class="pill" title={tr('Noch nicht auf dem Remote')}>{tr('neu')}</span>{/if}
    </button>
    <button class="btn sync-more" disabled={!!busy} onclick={onSyncMenu} aria-label={tr('Fetch, Pull und Push')} title={tr('Fetch, Pull und Push einzeln')}>▾</button>
  </span>
  <button class="me" onclick={onMeMenu} title={identity.name ? `${identity.name} <${identity.email}>` : tr('Git-Identität')} aria-label={tr('Konto und Ansicht')}
    style:background={`var(--lane${personColor(identity.email || identity.name || '?')})`}>{identity.name ? initials(identity.name) : '?'}</button>
</div>
