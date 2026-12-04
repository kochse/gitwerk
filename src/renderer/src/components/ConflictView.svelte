<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { parseConflicts, resolveText, type Choice } from '../conflict'

  interface Props {
    path: string
    load: () => Promise<string>
    onSave: (content: string) => Promise<boolean>
    onTake: (side: 'ours' | 'theirs') => void
    onClose: () => void
    /** asks Claude for the whole resolved file; null if it could not */
    onSuggest?: () => Promise<string | null>
  }
  let { path, load, onSave, onTake, onClose, onSuggest }: Props = $props()

  let suggestion = $state<string | null>(null)
  let suggesting = $state(false)

  async function suggest() {
    if (!onSuggest) return
    suggesting = true
    try {
      suggestion = await onSuggest()
    } finally {
      suggesting = false
    }
  }

  async function takeSuggestion() {
    if (suggestion === null) return
    saving = true
    try {
      if (await onSave(suggestion)) onClose()
    } finally {
      saving = false
    }
  }

  let content = $state<string | null>(null)
  let error = $state<string | null>(null)
  let choices = $state<Choice[]>([])
  let saving = $state(false)

  $effect(() => {
    path
    suggestion = null
    content = null
    error = null
    load()
      .then((c) => {
        content = c
        choices = parseConflicts(c).map(() => null)
      })
      .catch((e) => (error = (e as Error).message))
  })

  const parts = $derived(content === null ? [] : parseConflicts(content))
  const total = $derived(parts.filter((p) => p.kind === 'conflict').length)
  const done = $derived(parts.filter((p, i) => p.kind === 'conflict' && choices[i]).length)

  const lines = (t: string) => (t ? t.replace(/\n$/, '').split('\n') : [])

  async function save() {
    saving = true
    try {
      if (await onSave(resolveText(parts, choices))) onClose()
    } finally {
      saving = false
    }
  }
</script>

<div class="diff mono conflict">
  <div class="dh">
    <span class="dh-title">{path}</span>
    <span class="dh-sub">{tr('Konflikt')}</span>
    {#if total > 0}<span class="dim">{tr('{done} von {total} gelöst', { done, total })}</span>{/if}
    <span class="spacer"></span>
    {#if onSuggest && suggestion === null}
      <button class="btn small ai" disabled={suggesting || total === 0} onclick={suggest} title={tr('Claude schlägt eine zusammengeführte Fassung der ganzen Datei vor')}>
        {#if suggesting}<span class="spin"></span> {tr('Denke nach…')}{:else}{tr('✨ KI-Vorschlag')}{/if}
      </button>
    {/if}
    <button class="btn small" onclick={() => onTake('ours')} title={tr('Die Datei komplett aus dem aktuellen Branch übernehmen')}>{tr('Ganz: unsere')}</button>
    <button class="btn small" onclick={() => onTake('theirs')} title={tr('Die Datei komplett aus dem eingehenden Branch übernehmen')}>{tr('Ganz: deren')}</button>
    <button class="btn small primary" disabled={total === 0 || done < total || saving} onclick={save}>{tr('Speichern & als gelöst markieren')}</button>
    <button class="btn small" onclick={onClose} title={tr('Zurück zum Verlauf (Esc)')}>✕</button>
  </div>

  {#if suggestion !== null}
    <div class="cf-bar ai-bar">
      <span>{tr('✨ Vorschlag von Claude – vor dem Übernehmen prüfen und bei Bedarf bearbeiten')}</span>
      <span class="spacer"></span>
      <button class="btn small" onclick={() => (suggestion = null)}>{tr('Verwerfen')}</button>
      <button class="btn small primary" disabled={saving} onclick={takeSuggestion}>{tr('Übernehmen & als gelöst markieren')}</button>
    </div>
    <textarea class="suggest-edit mono" bind:value={suggestion} spellcheck="false"></textarea>
  {:else if error}
    <div class="empty">{error}</div>
  {:else if content !== null && total === 0}
    <div class="empty">{tr('Keine Konfliktmarker gefunden. Wähle oben eine Seite für die ganze Datei.')}</div>
  {/if}

  {#if suggestion === null}
  {#each parts as p, i (i)}
    {#if p.kind === 'text'}
      {#each lines(p.text) as l, k (k)}<div class="dl"><span class="tx">{l}</span></div>{/each}
    {:else if choices[i]}
      <div class="cf-bar resolved">
        <span>✓ {choices[i] === 'ours' ? tr('unsere ({oursLabel})', { oursLabel: p.oursLabel }) : choices[i] === 'theirs' ? tr('deren ({theirsLabel})', { theirsLabel: p.theirsLabel }) : 'beide'}</span>
        <button class="btn small" onclick={() => (choices[i] = null)}>{tr('↺ Ändern')}</button>
      </div>
      {@const t = choices[i] === 'ours' ? p.ours : choices[i] === 'theirs' ? p.theirs : p.ours + p.theirs}
      {#if t}
        {#each lines(t) as l, k (k)}<div class="dl picked"><span class="tx">{l}</span></div>{/each}
      {/if}
    {:else}
      <div class="cf-bar">
        <span class="cf-ours">{tr('◀ unsere · {oursLabel}', { oursLabel: p.oursLabel })}</span>
        <span class="spacer"></span>
        <button class="btn small" onclick={() => (choices[i] = 'ours')}>{tr('Unsere übernehmen')}</button>
        <button class="btn small" onclick={() => (choices[i] = 'theirs')}>{tr('Deren übernehmen')}</button>
        <button class="btn small" onclick={() => (choices[i] = 'both')}>{tr('Beide')}</button>
      </div>
      {#each lines(p.ours) as l, k (k)}<div class="dl ours"><span class="tx">{l}</span></div>{/each}
      <div class="cf-mid"><span class="cf-theirs">{tr('▶ deren · {theirsLabel}', { theirsLabel: p.theirsLabel })}</span></div>
      {#each lines(p.theirs) as l, k (k)}<div class="dl theirs"><span class="tx">{l}</span></div>{/each}
    {/if}
  {/each}
  {/if}
</div>
