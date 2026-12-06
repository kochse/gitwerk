<script lang="ts">
  import type { Snippet } from 'svelte'
  import { tr } from '../i18n.svelte'
  import type { GitHubInfo, LocalChecksRun, RemoteProgress, ShipState, StatusInfo } from '../../../shared/types'
  import { checksSummary } from '../../../shared/localChecks'
  import { initials, personColor } from '../util'
  import { shipLabel } from '../ship'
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
    /** last Claude Code run (/ship, /steward, CI fix) of this repository */
    ship: ShipState | null
    onShip: () => void
    /** last local checks run of this repository */
    checks: LocalChecksRun | null
    onChecks: () => void
    /** the menu next to the Ship button: /ship, /steward, fix CI */
    onShipMenu: (e: MouseEvent) => void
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
    ship,
    onShip,
    checks,
    onChecks,
    onShipMenu,
    onOpenUrl,
    onCreatePr,
    onPalette,
    onCancelRemote,
    onUndo,
    onNewBranch,
    onStash,
    onSync,
    onSyncMenu,
    onMeMenu
  }: Props = $props()
  const mod = $derived(isMac ? '⌘' : tr('Strg+'))

  let barEl: HTMLDivElement | undefined = $state()
  let tabsEl: HTMLDivElement | undefined = $state()
  let toolsEl: HTMLDivElement | undefined = $state()
  let stacked = $state(false)

  $effect(() => {
    const bar = barEl
    const tb = tabsEl
    const tl = toolsEl
    if (!bar || !tb || !tl) return

    const measure = () => {
      const strip = tb.querySelector('.rtabs') as HTMLElement | null
      const addBtn = tb.querySelector('.rtab-add') as HTMLElement | null
      const chip = tb.querySelector('.gh-chip') as HTMLElement | null
      const tabsNeed = (strip ? strip.scrollWidth : tb.scrollWidth) + (addBtn ? addBtn.offsetWidth + 6 : 0) + (chip ? chip.offsetWidth + 8 : 0)
      // Natural width of the tools row (without spacer inflation)
      let toolsNeed = 0
      for (const ch of tl.children) {
        const el = ch as HTMLElement
        if (el.classList.contains('spacer')) continue
        toolsNeed += (el.classList.contains('cmdbar') ? Math.min(220, Math.max(el.offsetWidth, 160)) : el.offsetWidth) + 6
      }
      const avail = bar.clientWidth - (isMac ? 84 : 12) - 24
      const totalNeed = tabsNeed + toolsNeed + 16
      if (!stacked && totalNeed > avail) stacked = true
      else if (stacked && totalNeed < avail - 24) stacked = false
    }

    const ro = new ResizeObserver(measure)
    ro.observe(bar)
    ro.observe(tb)
    ro.observe(tl)
    const mo = new MutationObserver(measure)
    mo.observe(tb, { childList: true, subtree: true, characterData: true })
    requestAnimationFrame(measure)
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  })
</script>

<div class="titlebar" class:mac={isMac} class:stacked bind:this={barEl}>
  <div class="tb-tabs" bind:this={tabsEl}>
    {@render tabs()}
    {#if gh?.current}
      {@const pr = gh.current}
      <button class="chip gh-chip" onclick={() => onOpenUrl(pr.url)} title={tr('{title}\nAuf GitHub öffnen', { title: pr.title })}
        >⇄ #{pr.number}</button
      >
    {/if}
    {#if gh?.error}<span class="gh-err" title={gh.error}>{tr('GitHub ⚠')}</span>{/if}
  </div>
  <div class="tb-tools" bind:this={toolsEl}>
    <button class="cmdbar" onclick={onPalette} title={tr('Befehlspalette ({p0}K)', { p0: mod })}>
      <span class="cmd-ico">⌕</span><span class="cmd-text">{tr('Suchen, Branch wechseln oder Befehl ausführen…')}</span><kbd
        >{isMac ? '⌘K' : tr('Strg+K')}</kbd
      >
    </button>
    <div class="spacer"></div>
    {#if busy}<span class="spin" title={busy}></span>{/if}
    <ProgressPill {progress} onCancel={onCancelRemote} />
    <button
      class="btn icon-only ghost"
      disabled={!!busy || !status?.undo}
      onclick={onUndo}
      aria-label={tr('Rückgängig')}
      title={status?.undo ? tr('Rückgängig: {undo} ({p0}Z)', { undo: status.undo, p0: mod }) : tr('Nichts zum Rückgängigmachen')}>↶</button
    >
    <button class="btn" disabled={!!busy} onclick={onNewBranch}>{tr('⑂ Branch')}</button>
    <button class="btn" disabled={!!busy || changeCount === 0} onclick={onStash}>{tr('⊟ Stash')}</button>
    <button
      class="btn checks-btn {checks ? (checks.running ? 'running' : checks.outcome) : ''}"
      onclick={onChecks}
      title={checks ? checksSummary(checks) : tr('Lokale Checks: Tests und Builds auf diesem Rechner statt in GitHub Actions')}
    >
      {#if checks?.running}<span class="ship-dot"></span>{/if}{checks && !checks.running ? (checks.outcome === 'success' ? '✓' : '✕') : '✓'}
      {tr('Checks')}
    </button>
    <span class="ship-split">
      <button
        class="btn ship-btn"
        class:running={ship?.running}
        disabled={!hasRemote && !ship}
        onclick={onShip}
        title={ship?.running
          ? `${shipLabel(ship.command)}: ${ship.status ?? tr('läuft…')}`
          : tr('Claude Code /ship: committen, pushen, Pull Request öffnen und bis zum Merge betreuen')}
      >
        {#if ship?.running}<span class="ship-dot"></span>{/if}{tr('🚀 Ship')}
      </button>
      <button
        class="btn ship-more"
        disabled={!hasRemote && !ship}
        onclick={onShipMenu}
        aria-label={tr('Claude-Code-Befehle')}
        title={tr('/ship, /steward oder CI reparieren')}>▾</button
      >
    </span>
    <span class="sync" class:due={syncDue}>
      <button class="btn sync-main" disabled={!!busy || !hasRemote} onclick={onSync} title={syncLabel}>
        {tr('⇅ Synchronisieren')}
        {#if status?.ahead}<span class="pill" title={tr('Noch nicht gepusht')}>↑{status.ahead}</span>{/if}
        {#if status?.behind}<span class="pill" title={tr('Auf dem Remote neu')}>↓{status.behind}</span>{/if}
        {#if hasRemote && status?.branch && !status.tracking && !status.detached}<span class="pill" title={tr('Noch nicht auf dem Remote')}
            >{tr('neu')}</span
          >{/if}
      </button>
      <button
        class="btn sync-more"
        disabled={!!busy}
        onclick={onSyncMenu}
        aria-label={tr('Fetch, Pull und Push')}
        title={tr('Fetch, Pull und Push einzeln')}>▾</button
      >
    </span>
    <button
      class="me"
      onclick={onMeMenu}
      title={identity.name ? `${identity.name} <${identity.email}>` : tr('Git-Identität')}
      aria-label={tr('Konto und Ansicht')}
      style:background={`var(--lane${personColor(identity.email || identity.name || '?')})`}
      >{identity.name ? initials(identity.name) : '?'}</button
    >
  </div>
</div>

<style>
  .ship-btn.running,
  .checks-btn.running {
    border-color: var(--acc);
    color: var(--acc);
  }
  .checks-btn.success {
    color: var(--ok-fg);
  }
  .checks-btn.failure,
  .checks-btn.error,
  .checks-btn.stopped {
    color: var(--err-fg);
  }
  .ship-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--acc);
    display: inline-block;
    margin-right: 6px;
    animation: ship-pulse 1.4s ease-in-out infinite;
  }
  @keyframes ship-pulse {
    50% {
      opacity: 0.3;
    }
  }
</style>
