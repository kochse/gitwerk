<script lang="ts">
  import { onMount } from 'svelte'
  import type { ReflogEntry } from '../../../shared/types'
  import { relTime } from '../util'

  interface Props {
    load: () => Promise<ReflogEntry[]>
    onJump: (hash: string) => void
    onCheckout: (hash: string) => void
    onCreateBranch: (hash: string) => void
    onReset: (hash: string) => void
    onCopy: (hash: string) => void
    onClose: () => void
  }
  let { load, onJump, onCheckout, onCreateBranch, onReset, onCopy, onClose }: Props = $props()

  let entries = $state.raw<ReflogEntry[] | null>(null)
  let error = $state<string | null>(null)
  let query = $state('')

  onMount(() => {
    load()
      .then((list) => (entries = list))
      .catch((e) => (error = (e as Error).message))
  })

  const filtered = $derived.by(() => {
    if (!entries) return []
    const q = query.trim().toLowerCase()
    if (!q) return entries
    return entries.filter(
      (e) =>
        e.hash.toLowerCase().includes(q) ||
        e.ref.toLowerCase().includes(q) ||
        e.action.toLowerCase().includes(q) ||
        e.message.toLowerCase().includes(q)
    )
  })

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose()
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onClose} onkeydown={onKey}>
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="modal wide reflog-modal" onclick={(e) => e.stopPropagation()}>
    <div class="row" style="align-items: center">
      <h3>Reflog</h3>
      <span class="dim" style="font-size: 12px">Verlauf aller HEAD-Bewegungen</span>
      <div class="spacer"></div>
      <button class="btn small" onclick={onClose}>✕ Schließen</button>
    </div>

    <input class="input" placeholder="⌕ Reflog filtern (Aktion, Nachricht, SHA)…" bind:value={query} />

    <div class="reflog-list">
      {#if error}
        <div class="empty">{error}</div>
      {:else if !entries}
        <div class="empty"><span class="spin"></span> Lade Reflog…</div>
      {:else if filtered.length === 0}
        <div class="empty">Keine Einträge</div>
      {:else}
        {#each filtered as e (`${e.ref}-${e.hash}`)}
          <div class="reflog-row">
            <span class="mono reflog-ref">{e.ref}</span>
            <span class="mono dim">{e.hash.slice(0, 7)}</span>
            <span class="reflog-act">{e.action}</span>
            <span class="reflog-msg" title={e.message}>{e.message}</span>
            <span class="dim reflog-date" title={new Date(e.date).toLocaleString('de-DE')}>{relTime(e.date)}</span>
            <span class="acts">
              <button class="iconbtn" title="Im Verlauf zeigen" onclick={() => { onJump(e.hash); onClose() }}>⌖</button>
              <button class="iconbtn" title="Auschecken (detached)" onclick={() => { onCheckout(e.hash); onClose() }}>⎇</button>
              <button class="iconbtn" title="Branch hier erstellen" onclick={() => { onCreateBranch(e.hash); onClose() }}>⑂</button>
              <button class="iconbtn" title="Aktuellen Branch hierher zurücksetzen (mixed)" onclick={() => { onReset(e.hash); onClose() }}>↺</button>
              <button class="iconbtn" title="SHA kopieren" onclick={() => onCopy(e.hash)}>⧉</button>
            </span>
          </div>
        {/each}
      {/if}
    </div>
  </div>
</div>
