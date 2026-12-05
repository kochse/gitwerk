<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { WorktreeStatus } from '../../../shared/types'
  import { removeBlocker, sortWorktrees, syncLabel } from '../../../shared/worktrees'
  import { relTime } from '../util'

  interface Props {
    load: () => Promise<WorktreeStatus[]>
    onOpenTab: (path: string) => void
    onOpenIn: (path: string, where: 'editor' | 'terminal') => void
    /** asks, removes; true if it was removed */
    onRemove: (w: WorktreeStatus) => Promise<boolean>
    onAdd: () => void
    onClose: () => void
  }
  let { load, onOpenTab, onOpenIn, onRemove, onAdd, onClose }: Props = $props()

  let list = $state.raw<WorktreeStatus[]>([])
  let loading = $state(true)
  let error = $state<string | null>(null)
  let busy = $state<string | null>(null)

  async function refresh(quiet = false) {
    if (!quiet) loading = true
    try {
      list = sortWorktrees(await load())
      error = null
    } catch (e) {
      error = (e as Error).message
    } finally {
      loading = false
    }
  }

  $effect(() => {
    refresh()
    // parallel sessions keep working: refresh now and then while the overview is open
    const t = setInterval(() => refresh(true), 5000)
    return () => clearInterval(t)
  })

  async function remove(w: WorktreeStatus) {
    busy = w.path
    try {
      if (await onRemove(w)) await refresh(true)
    } finally {
      busy = null
    }
  }

  const base = (p: string) => p.split(/[\\/]/).pop() ?? p
  const shipLabel = (s: NonNullable<WorktreeStatus['ship']>) =>
    s.running
      ? tr('/ship läuft')
      : s.outcome === 'success'
        ? tr('/ship fertig')
        : s.outcome === 'stopped'
          ? tr('/ship abgebrochen')
          : tr('/ship mit Fehler')
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onclick={onClose}>
  <div class="modal wide worktrees" onclick={(e) => e.stopPropagation()}>
    <div class="modal-head">
      <div>
        <h2>{tr('Worktrees')}</h2>
        <p class="dim">{tr('Alle Arbeitsordner dieses Repositorys – z. B. für parallel laufende Claude-Sessions.')}</p>
      </div>
      <button class="btn small" onclick={onAdd}>{tr('＋ Neuer Worktree')}</button>
      <button class="iconbtn" onclick={onClose} title={tr('Schließen (Esc)')}>✕</button>
    </div>

    {#if loading}
      <div class="empty"><span class="spin"></span></div>
    {:else if error}
      <div class="empty">{error}</div>
    {:else}
      <div class="wt-list">
        {#each list as w (w.path)}
          {@const blocker = removeBlocker(w)}
          {@const sync = syncLabel(w)}
          <div class="wt-row" class:current={w.current} data-path={w.path}>
            <div class="wt-main">
              <div class="wt-top">
                <b class="wt-branch">{w.branch ?? tr('detached {p0}', { p0: w.head.slice(0, 7) })}</b>
                {#if w.current}<span class="chip-mini">{tr('dieser Tab')}</span>{/if}
                {#if w.locked}<span class="chip-mini">{tr('gesperrt')}</span>{/if}
                {#if w.missing}<span class="badge-dirty">{tr('Ordner fehlt')}</span>{/if}
                {#if sync}<span class="mono dim" title={tr('Commits vor/hinter dem Upstream')}>{sync}</span>{/if}
                {#if w.changes > 0}
                  <span class="badge-dirty wt-changes">{tr('{n} geändert', { n: w.changes })}</span>
                {:else if !w.missing}
                  <span class="dim wt-clean">{tr('sauber')}</span>
                {/if}
                {#if w.ship}
                  <span class="wt-ship" class:running={w.ship.running} title={w.ship.status ?? ''}>
                    {#if w.ship.running}<span class="spin"></span>{/if}{shipLabel(w.ship)}
                  </span>
                {/if}
              </div>
              <div class="dim wt-sub">
                <span class="mono" title={w.path}>{base(w.path)}</span>
                {#if w.subject}· {w.subject}{/if}
                {#if w.date}· {relTime(w.date)}{/if}
              </div>
            </div>
            <div class="wt-acts">
              {#if !w.current}
                <button class="btn small" disabled={w.missing} onclick={() => onOpenTab(w.path)}>{tr('Als Tab öffnen')}</button>
              {/if}
              <button class="btn small" disabled={w.missing} title={tr('Im Editor öffnen')} onclick={() => onOpenIn(w.path, 'editor')}
                >{tr('Editor')}</button
              >
              <button class="btn small" disabled={w.missing} title={tr('Im Terminal öffnen')} onclick={() => onOpenIn(w.path, 'terminal')}
                >{tr('Terminal')}</button
              >
              {#if !w.current}
                <button
                  class="btn small danger"
                  disabled={!!blocker || busy !== null}
                  title={blocker ?? tr('Worktree entfernen…')}
                  onclick={() => remove(w)}
                >
                  {#if busy === w.path}<span class="spin"></span>{:else}{tr('Entfernen')}{/if}
                </button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .modal-head {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .modal-head > div {
    flex: 1;
  }
  .wt-list {
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .wt-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 8px;
  }
  .wt-row.current {
    border-color: var(--sel-line);
    background: var(--sel-soft);
  }
  .wt-main {
    flex: 1;
    min-width: 0;
  }
  .wt-top {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .wt-sub {
    font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-top: 2px;
  }
  .wt-acts {
    display: flex;
    gap: 4px;
    flex: none;
  }
  .wt-ship {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--purple-bg);
    color: var(--purple);
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }
  .wt-ship.running {
    background: var(--ai-hover-bg);
    color: var(--ai-fg);
  }
</style>
