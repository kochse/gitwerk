<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { ConflictStages } from '../../../shared/types'
  import { parseConflicts, type Choice } from '../conflict'
  import { langFor, tokenize } from '../highlight'

  interface Props {
    path: string
    load: () => Promise<string>
    loadStages?: () => Promise<ConflictStages>
    onSave: (content: string) => Promise<boolean>
    onTake: (side: 'ours' | 'theirs') => void
    onClose: () => void
    /** asks Claude for the whole resolved file; null if it could not */
    onSuggest?: () => Promise<string | null>
    /** asks Claude to explain & suggest a merge for one conflict block */
    onSuggestBlock?: (ours: string, theirs: string, base: string | null) => Promise<string | null>
  }
  let { path, load, loadStages, onSave, onTake, onClose, onSuggest, onSuggestBlock }: Props = $props()

  const lang = $derived(langFor(path))

  let mode = $state<'blocks' | 'threeway'>('blocks')
  let showBase = $state(false)
  let stages = $state<ConflictStages | null>(null)
  let resultText = $state('')

  let suggestion = $state<string | null>(null)
  let suggesting = $state(false)

  let blockAi = $state<Record<number, { loading: boolean; text: string | null; code: string | null }>>({})
  let customText = $state<Record<number, string>>({})

  async function suggest() {
    if (!onSuggest) return
    suggesting = true
    try {
      suggestion = await onSuggest()
    } finally {
      suggesting = false
    }
  }

  async function suggestOne(i: number, ours: string, theirs: string, base: string | null) {
    if (!onSuggestBlock) return
    blockAi = { ...blockAi, [i]: { loading: true, text: null, code: null } }
    try {
      const res = await onSuggestBlock(ours, theirs, base)
      if (!res) {
        blockAi = { ...blockAi, [i]: { loading: false, text: null, code: null } }
        return
      }
      const m = /```[^\n]*\n([\s\S]*?)\n?```/.exec(res)
      const code = m ? m[1] + (ours.endsWith('\n') || theirs.endsWith('\n') ? '\n' : '') : null
      const explanation = m ? res.slice(0, m.index).trim() : res.trim()
      blockAi = { ...blockAi, [i]: { loading: false, text: explanation, code } }
    } catch {
      blockAi = { ...blockAi, [i]: { loading: false, text: null, code: null } }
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
  let choices = $state<(Choice | 'custom')[]>([])
  let saving = $state(false)

  $effect(() => {
    path
    suggestion = null
    content = null
    stages = null
    error = null
    blockAi = {}
    customText = {}
    const loader = loadStages ? loadStages().then((s) => ((stages = s), s.content)) : load()
    loader
      .then((c) => {
        content = c
        resultText = c
        choices = parseConflicts(c).map(() => null)
      })
      .catch((e) => (error = (e as Error).message))
  })

  const parts = $derived(content === null ? [] : parseConflicts(content))
  const total = $derived(parts.filter((p) => p.kind === 'conflict').length)
  const done = $derived(parts.filter((p, i) => p.kind === 'conflict' && choices[i]).length)
  const hasMarkersInResult = $derived(/^(<{7}|={7}|>{7})/m.test(resultText))

  const lines = (t: string) => (t ? t.replace(/\n$/, '').split('\n') : [])

  function buildResolved(): string {
    return parts
      .map((p, i) => {
        if (p.kind === 'text') return p.text
        const c = choices[i]
        if (c === 'custom') return customText[i] ?? ''
        return c === 'ours' ? p.ours : c === 'theirs' ? p.theirs : p.ours + p.theirs
      })
      .join('')
  }

  function switchMode(next: 'blocks' | 'threeway') {
    if (next === 'threeway' && mode === 'blocks' && content !== null) {
      // Seed the editable center pane with currently chosen resolutions
      resultText = parts
        .map((p, i) => {
          if (p.kind === 'text') return p.text
          const c = choices[i]
          if (c === 'custom') return customText[i] ?? ''
          if (c === 'ours') return p.ours
          if (c === 'theirs') return p.theirs
          if (c === 'both') return p.ours + p.theirs
          return `<<<<<<< ${p.oursLabel}\n${p.ours}=======\n${p.theirs}>>>>>>> ${p.theirsLabel}\n`
        })
        .join('')
    }
    mode = next
  }

  async function save() {
    saving = true
    try {
      const out = mode === 'threeway' ? resultText : buildResolved()
      if (await onSave(out)) onClose()
    } finally {
      saving = false
    }
  }
</script>

<div class="diff mono conflict">
  <div class="dh">
    <span class="dh-title">{path}</span>
    <span class="dh-sub">{tr('Konflikt')}</span>
    {#if mode === 'blocks' && total > 0}<span class="dim">{tr('{done} von {total} gelöst', { done, total })}</span>{/if}
    <span class="spacer"></span>
    <button class="btn small" class:on={mode === 'blocks'} onclick={() => switchMode('blocks')}>{tr('☰ Blöcke')}</button>
    <button class="btn small" class:on={mode === 'threeway'} onclick={() => switchMode('threeway')}>{tr('◫ 3-Wege')}</button>
    {#if stages?.base !== null && stages?.base !== undefined}
      <button class="btn small" class:on={showBase} onclick={() => (showBase = !showBase)} title={tr('Gemeinsamen Vorfahren (Merge-Base) anzeigen')}>{tr('Basis')}</button>
    {/if}
    {#if onSuggest && suggestion === null}
      <button class="btn small ai" disabled={suggesting || total === 0} onclick={suggest} title={tr('Claude schlägt eine zusammengeführte Fassung der ganzen Datei vor')}>
        {#if suggesting}<span class="spin"></span> {tr('Denke nach…')}{:else}{tr('✨ KI-Vorschlag')}{/if}
      </button>
    {/if}
    <button class="btn small" onclick={() => onTake('ours')} title={tr('Die Datei komplett aus dem aktuellen Branch übernehmen')}>{tr('Ganz: unsere')}</button>
    <button class="btn small" onclick={() => onTake('theirs')} title={tr('Die Datei komplett aus dem eingehenden Branch übernehmen')}>{tr('Ganz: deren')}</button>
    <button
      class="btn small primary"
      disabled={saving || (mode === 'threeway' ? hasMarkersInResult : total === 0 || done < total)}
      onclick={save}
    >
      {tr('Speichern & als gelöst markieren')}
    </button>
    <button class="btn small" onclick={onClose} title={tr('Zurück zum Verlauf (Esc)')}>✕</button>
  </div>

  {#snippet hi(l: string)}
    {#each tokenize(l, lang) as tk, j (j)}{#if tk.kind}<span class="sy-{tk.kind}">{tk.text}</span>{:else}{tk.text}{/if}{/each}
  {/snippet}
  {#snippet hiBlock(code: string)}
    {#each lines(code) as l, k (k)}{@render hi(l)}{'\n'}{/each}
  {/snippet}

  {#if showBase && stages?.base !== null && stages?.base !== undefined}
    <div class="cf-base-box">
      <div class="cf-bar"><span>{tr('Merge-Base (Original vor beiden Änderungen)')}</span></div>
      <pre class="cf-pane-code">{@render hiBlock(stages.base)}</pre>
    </div>
  {/if}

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
  {:else if mode === 'threeway'}
    <div class="threeway">
      <div class="tw-col">
        <div class="cf-bar"><span class="cf-ours">{tr('Unsere Version (HEAD)')}</span></div>
        <pre class="cf-pane-code">{#if stages?.ours != null}{@render hiBlock(stages.ours)}{:else}{tr('(nicht verfügbar)')}{/if}</pre>
      </div>
      <div class="tw-col tw-mid">
        <div class="cf-bar">
          <span>{tr('Ergebnis (editierbar)')}</span>
          <span class="spacer"></span>
          {#if hasMarkersInResult}<span class="tw-warn">{tr('Noch Konfliktmarker vorhanden')}</span>{:else}<span class="tw-ok">✓ {tr('Bereit')}</span>{/if}
        </div>
        <textarea class="tw-edit mono" bind:value={resultText} spellcheck="false"></textarea>
      </div>
      <div class="tw-col">
        <div class="cf-bar"><span class="cf-theirs">{tr('Eingehende Version')}</span></div>
        <pre class="cf-pane-code">{#if stages?.theirs != null}{@render hiBlock(stages.theirs)}{:else}{tr('(nicht verfügbar)')}{/if}</pre>
      </div>
    </div>
  {:else if content !== null && total === 0}
    <div class="empty">{tr('Keine Konfliktmarker gefunden. Wähle oben eine Seite für die ganze Datei.')}</div>
  {/if}

  {#if suggestion === null && mode === 'blocks'}
  {#each parts as p, i (i)}
    {#if p.kind === 'text'}
      {#each lines(p.text) as l, k (k)}<div class="dl"><span class="tx">{@render hi(l)}</span></div>{/each}
    {:else if choices[i]}
      <div class="cf-bar resolved">
        <span>✓ {choices[i] === 'ours' ? tr('unsere ({oursLabel})', { oursLabel: p.oursLabel }) : choices[i] === 'theirs' ? tr('deren ({theirsLabel})', { theirsLabel: p.theirsLabel }) : choices[i] === 'custom' ? tr('KI-Vorschlag') : 'beide'}</span>
        <button class="btn small" onclick={() => (choices[i] = null)}>{tr('↺ Ändern')}</button>
      </div>
      {@const t = choices[i] === 'ours' ? p.ours : choices[i] === 'theirs' ? p.theirs : choices[i] === 'custom' ? (customText[i] ?? '') : p.ours + p.theirs}
      {#if t}
        {#each lines(t) as l, k (k)}<div class="dl picked"><span class="tx">{@render hi(l)}</span></div>{/each}
      {/if}
    {:else}
      <div class="cf-bar">
        <span class="cf-ours">{tr('◀ unsere · {oursLabel}', { oursLabel: p.oursLabel })}</span>
        <span class="spacer"></span>
        {#if onSuggestBlock}
          <button
            class="btn small ai"
            disabled={blockAi[i]?.loading}
            onclick={() => suggestOne(i, p.ours, p.theirs, p.base ?? stages?.base ?? null)}
          >
            {#if blockAi[i]?.loading}<span class="spin"></span>{:else}{tr('✨ Block erklären')}{/if}
          </button>
        {/if}
        <button class="btn small" onclick={() => (choices[i] = 'ours')}>{tr('Unsere übernehmen')}</button>
        <button class="btn small" onclick={() => (choices[i] = 'theirs')}>{tr('Deren übernehmen')}</button>
        <button class="btn small" onclick={() => (choices[i] = 'both')}>{tr('Beide')}</button>
      </div>
      {#if blockAi[i]?.text || blockAi[i]?.code}
        <div class="cf-ai-block">
          {#if blockAi[i].text}<div class="cf-ai-exp">{blockAi[i].text}</div>{/if}
          {#if blockAi[i].code !== null}
            <div class="cf-ai-actions">
              <button
                class="btn small primary"
                onclick={() => {
                  customText = { ...customText, [i]: blockAi[i].code! }
                  choices[i] = 'custom'
                }}
              >
                {tr('KI-Lösung für diesen Block übernehmen')}
              </button>
            </div>
          {/if}
        </div>
      {/if}
      {#each lines(p.ours) as l, k (k)}<div class="dl ours"><span class="tx">{@render hi(l)}</span></div>{/each}
      {#if p.base !== undefined}
        <div class="cf-mid"><span class="dim">{tr('◆ Basis (Original)')}</span></div>
        {#each lines(p.base) as l, k (k)}<div class="dl"><span class="tx dim">{@render hi(l)}</span></div>{/each}
      {/if}
      <div class="cf-mid"><span class="cf-theirs">{tr('▶ deren · {theirsLabel}', { theirsLabel: p.theirsLabel })}</span></div>
      {#each lines(p.theirs) as l, k (k)}<div class="dl theirs"><span class="tx">{@render hi(l)}</span></div>{/each}
    {/if}
  {/each}
  {/if}
</div>

