<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { RepoSummary } from '../../../shared/types'
  import { personColor, relTime } from '../util'

  interface Props {
    recent: string[]
    recentInfo: RepoSummary[]
    busy: boolean
    isMac: boolean
    onOpenDialog: () => void
    onInit: () => void
    onClone: () => void
    onOpen: (path: string) => void
    onDrop: (e: DragEvent) => void
  }
  let { recent, recentInfo, busy, isMac, onOpenDialog, onInit, onClone, onOpen, onDrop }: Props = $props()
  let dropping = $state(false)
  const name = (p: string) => p.split(/[\\/]/).pop()
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="welcome"
  class:dropping
  ondragover={(e) => (e.preventDefault(), (dropping = true))}
  ondragleave={(e) => e.target === e.currentTarget && (dropping = false)}
  ondrop={(e) => ((dropping = false), onDrop(e))}
>
  <div class="card">
    <h1>Git<span>werk</span></h1>
    <p class="dim">{tr('Öffne ein lokales Repository oder klone eines.')}</p>
    <div class="row">
      <button class="btn primary" onclick={onOpenDialog}>{tr('Repository öffnen…')}</button>
      <button class="btn" onclick={onInit}>Neues Repo…</button>
      <button class="btn" onclick={onClone}>{tr('Klonen…')}</button>
      {#if busy}<span class="spin"></span>{/if}
    </div>
    <p class="dim kbd-hint">
      {tr('Ordner hierher ziehen zum Öffnen · {p0}K öffnet die Befehlspalette', { p0: isMac ? '⌘' : tr('Strg+') })}
    </p>
    {#if recent.length > 0}
      <div class="sec" style="padding: 8px 2px 4px">{tr('Zuletzt geöffnet')}</div>
      <div class="recent">
        {#each recent as p (p)}
          {@const info = recentInfo.find((r) => r.path === p)}
          <button class="recent-card" class:missing={info?.missing} disabled={info?.missing} onclick={() => onOpen(p)} title={p}>
            <span class="rc-avatar" style:background={`var(--lane${personColor(p)})`}>{name(p)?.[0]?.toUpperCase() ?? '?'}</span>
            <span class="rc-main">
              <span class="rc-name"
                >{name(p)}
                {#if info && !info.missing}
                  <span class="rc-branch">⎇ {info.branch ?? tr('detached HEAD')}</span>
                  {#if info.changes}<span class="rc-badge mod" title={tr('Geänderte Dateien')}>● {info.changes}</span>{/if}
                  {#if info.ahead}<span class="rc-badge" title={tr('Noch nicht gepusht')}>↑{info.ahead}</span>{/if}
                  {#if info.behind}<span class="rc-badge" title={tr('Auf dem Remote neu')}>↓{info.behind}</span>{/if}
                {/if}
              </span>
              {#if info?.missing}
                <small>{tr('Nicht gefunden – verschoben oder gelöscht?')} · {p}</small>
              {:else if info?.subject}
                <small>{info.subject} · {relTime(info.date ?? 0)}</small>
              {:else}
                <small>{p}</small>
              {/if}
            </span>
          </button>
        {/each}
      </div>
    {/if}
  </div>
</div>
