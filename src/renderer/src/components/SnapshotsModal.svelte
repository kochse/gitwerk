<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { SnapshotEntry } from '../../../shared/types'

  interface Props {
    load: () => Promise<SnapshotEntry[]>
    onCreate: (label: string) => Promise<SnapshotEntry | null>
    onRestore: (entry: SnapshotEntry) => Promise<void>
    onClose: () => void
  }
  let { load, onCreate, onRestore, onClose }: Props = $props()

  let entries = $state<SnapshotEntry[]>([])
  let loading = $state(true)
  let error = $state<string | null>(null)
  let label = $state('')
  let busyId = $state<string | null>(null)
  let creating = $state(false)

  async function refresh() {
    loading = true
    error = null
    try {
      entries = await load()
    } catch (e) {
      error = (e as Error).message
    } finally {
      loading = false
    }
  }

  $effect(() => {
    refresh()
  })

  async function create() {
    creating = true
    try {
      const created = await onCreate(label.trim())
      if (created) {
        label = ''
        await refresh()
      }
    } finally {
      creating = false
    }
  }

  async function restore(e: SnapshotEntry) {
    busyId = e.id
    try {
      await onRestore(e)
      onClose()
    } finally {
      busyId = null
    }
  }

  function formatTime(ts: number): string {
    return new Date(ts).toLocaleString(undefined, {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onclick={onClose}>
  <div class="modal wide" onclick={(e) => e.stopPropagation()}>
    <div class="modal-head">
      <div>
        <h2>{tr('🛡 Sicherheitsnetz (Operation-Log)')}</h2>
        <p class="dim">
          {tr('Automatische Snapshots vor riskanten Git-Aktionen – inkl. uncommitteter Änderungen, bleiben auch nach Neustart erhalten.')}
        </p>
      </div>
      <button class="iconbtn" onclick={onClose} title={tr('Schließen (Esc)')}>✕</button>
    </div>

    <div class="snap-create">
      <input
        class="input"
        bind:value={label}
        placeholder={tr('Optionaler Name für manuellen Snapshot…')}
        onkeydown={(e) => e.key === 'Enter' && create()}
      />
      <button class="btn primary" disabled={creating} onclick={create}>
        {#if creating}<span class="spin"></span>{:else}{tr('+ Snapshot erstellen')}{/if}
      </button>
    </div>

    {#if loading}
      <div class="empty"><span class="spin"></span></div>
    {:else if error}
      <div class="empty">{error}</div>
    {:else if entries.length === 0}
      <div class="empty">
        {tr('Noch keine Snapshots gespeichert. Vor Commit, Reset, Rebase, Merge oder Verwerfen wird automatisch einer angelegt.')}
      </div>
    {:else}
      <div class="snap-list">
        {#each entries as e (e.id)}
          <div class="snap-row">
            <div class="snap-main">
              <div class="snap-top">
                <b>{e.action}</b>
                {#if e.branch}<span class="chip-mini">⎇ {e.branch}</span>{/if}
                <span class="mono dim">{e.head.slice(0, 7)}</span>
                {#if e.stashSha}
                  <span class="badge-dirty" title={tr('Enthält gesicherte Änderungen aus dem Arbeitsverzeichnis')}
                    >{tr('+ Arbeitsverzeichnis')}</span
                  >
                {/if}
              </div>
              <div class="dim snap-time">{formatTime(e.timestamp)}</div>
            </div>
            <button class="btn small" disabled={busyId !== null} onclick={() => restore(e)}>
              {#if busyId === e.id}<span class="spin"></span>{:else}{tr('↺ Wiederherstellen')}{/if}
            </button>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
