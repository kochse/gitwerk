<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { CommitRef, ConflictContext, ConflictStages } from '../../../shared/types'
  import { lockfileTool, parseConflicts, trivialResolution, type Choice, type TrivialKind } from '../conflict'
  import { relTime } from '../util'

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
    /** who changed the lines of each block, per side */
    loadContext?: () => Promise<ConflictContext>
    /** link to a pull request, null without GitHub */
    prUrl?: (n: number) => string | null
    onOpenUrl?: (url: string) => void
    /** opens the next conflicted file (after the last block of this one) */
    onNextFile?: () => void
    /** regenerates this file with its package manager (lockfiles only) */
    onRegenerate?: () => void
  }
  let { path, load, loadStages, onSave, onTake, onClose, onSuggest, onSuggestBlock, loadContext, prUrl, onOpenUrl, onNextFile, onRegenerate }: Props = $props()

  const lockTool = $derived(lockfileTool(path))
  let context = $state.raw<ConflictContext | null>(null)
  /** index (into parts) of the block the keys act on */
  let cur = $state(-1)
  let root = $state<HTMLElement | null>(null)

  const TRIVIAL_LABEL: Record<TrivialKind, string> = {
    get same() { return tr('auf beiden Seiten gleich') },
    get whitespace() { return tr('nur Leerraum') },
    get imports() { return tr('nur Imports') },
  }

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
    context = null
    cur = -1
    loadContext?.().then((c) => (context = c)).catch(() => {})
    const loader = loadStages ? loadStages().then((s) => ((stages = s), s.content)) : load()
    loader
      .then((c) => {
        content = c
        resultText = c
        choices = parseConflicts(c).map(() => null)
        cur = nextOpen(-1)
      })
      .catch((e) => (error = (e as Error).message))
  })

  const parts = $derived(content === null ? [] : parseConflicts(content))
  const total = $derived(parts.filter((p) => p.kind === 'conflict').length)
  const done = $derived(parts.filter((p, i) => p.kind === 'conflict' && choices[i]).length)
  const hasMarkersInResult = $derived(/^(<{7}|={7}|>{7})/m.test(resultText))

  /** context index of each block (ConflictContext lists blocks only) */
  const blockNo = $derived.by(() => {
    let n = 0
    return parts.map((p) => (p.kind === 'conflict' ? n++ : -1))
  })
  const trivials = $derived(parts.map((p) => (p.kind === 'conflict' ? trivialResolution(p) : null)))
  const openTrivial = $derived(trivials.filter((t, i) => t && !choices[i]).length)

  function nextOpen(from: number, dir: 1 | -1 = 1): number {
    const ps = content === null ? [] : parseConflicts(content)
    for (let i = from + dir; i >= 0 && i < ps.length; i += dir) if (ps[i].kind === 'conflict' && !choices[i]) return i
    return -1
  }
  function takeTrivial(i: number) {
    const t = trivials[i]
    if (!t) return
    customText = { ...customText, [i]: t.text }
    choices[i] = 'custom'
  }
  function takeAllTrivial() {
    trivials.forEach((t, i) => t && !choices[i] && takeTrivial(i))
    cur = nextOpen(-1)
  }
  function choose(i: number, c: Choice | 'custom') {
    if (i < 0) return
    choices[i] = c
    const n = nextOpen(i)
    cur = n === -1 ? nextOpen(-1) : n
  }
  function move(dir: 1 | -1) {
    const n = nextOpen(cur, dir)
    if (n !== -1) cur = n
    else if (dir === 1 && done === total && onNextFile) onNextFile()
  }

  // keep the current block in view
  $effect(() => {
    const i = cur
    if (i < 0 || !root) return
    queueMicrotask(() => root?.querySelector(`[data-block="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  })

  function onKey(e: KeyboardEvent) {
    if (mode !== 'blocks' || suggestion !== null || e.metaKey || e.ctrlKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
    if (document.querySelector('.backdrop, .ctx[role="menu"]')) return
    const k = e.key
    if (k === '1' || k === '2' || k === '3') {
      if (cur < 0) return
      choose(cur, k === '1' ? 'ours' : k === '2' ? 'theirs' : 'both')
    } else if (k === 'n' || k === 'j') move(1)
    else if (k === 'p' || k === 'k') move(-1)
    else if (k === 't' && cur >= 0 && trivials[cur]) {
      takeTrivial(cur)
      cur = nextOpen(cur) === -1 ? nextOpen(-1) : nextOpen(cur)
    } else if (k === 'Enter' && total > 0 && done === total && !saving) save()
    else return
    e.preventDefault()
  }

  const who = (c: CommitRef) => `${c.short} · ${c.author} · ${relTime(c.date)}`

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
      if (await onSave(out)) (onNextFile ?? onClose)()
    } finally {
      saving = false
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="diff mono conflict" bind:this={root}>
  <div class="dh">
    <span class="dh-title">{path}</span>
    <span class="dh-sub">{tr('Konflikt')}</span>
    {#if mode === 'blocks' && total > 0}<span class="dim">{tr('{done} von {total} gelöst', { done, total })}</span>{/if}
    {#if mode === 'blocks' && total > 0}
      <span class="cf-keys dim" title={tr('1 unsere · 2 deren · 3 beide · t trivial übernehmen · n/p nächster/vorheriger Block · Enter speichern, wenn alles gelöst ist')}>{tr('Tasten 1·2·3 · n/p')}</span>
    {/if}
    <span class="spacer"></span>
    {#if mode === 'blocks' && openTrivial > 0 && suggestion === null}
      <button class="btn small good" onclick={takeAllTrivial} title={tr('Gleiche Änderung auf beiden Seiten, nur Leerraum oder nur Imports')}>{tr('≡ Triviale übernehmen ({n})', { n: openTrivial })}</button>
    {/if}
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

  {#if lockTool && onRegenerate}
    <div class="cf-bar cf-lock">
      <span>{tr('Lockfile: statt Konflikte von Hand zu lösen, aus {manifest} neu erzeugen', { manifest: lockTool.manifest })}</span>
      <code class="dim">{lockTool.cmd.join(' ')}</code>
      <span class="spacer"></span>
      <button class="btn small primary" onclick={onRegenerate}>{tr('Neu erzeugen')}</button>
    </div>
  {/if}

  {#if showBase && stages?.base !== null && stages?.base !== undefined}
    <div class="cf-base-box">
      <div class="cf-bar"><span>{tr('Merge-Base (Original vor beiden Änderungen)')}</span></div>
      <pre class="cf-pane-code">{stages.base}</pre>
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
        <pre class="cf-pane-code">{stages?.ours ?? tr('(nicht verfügbar)')}</pre>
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
        <pre class="cf-pane-code">{stages?.theirs ?? tr('(nicht verfügbar)')}</pre>
      </div>
    </div>
  {:else if content !== null && total === 0}
    <div class="empty">{tr('Keine Konfliktmarker gefunden. Wähle oben eine Seite für die ganze Datei.')}</div>
  {/if}

  {#if suggestion === null && mode === 'blocks'}
  {#each parts as p, i (i)}
    {#if p.kind === 'text'}
      {#each lines(p.text) as l, k (k)}<div class="dl"><span class="tx">{l}</span></div>{/each}
    {:else if choices[i]}
      <div class="cf-bar resolved" data-block={i}>
        <span>✓ {choices[i] === 'ours' ? tr('unsere ({oursLabel})', { oursLabel: p.oursLabel }) : choices[i] === 'theirs' ? tr('deren ({theirsLabel})', { theirsLabel: p.theirsLabel }) : choices[i] === 'custom' ? (trivials[i] && customText[i] === trivials[i]!.text ? tr('trivial: {kind}', { kind: TRIVIAL_LABEL[trivials[i]!.kind] }) : tr('KI-Vorschlag')) : tr('beide')}</span>
        <button class="btn small" onclick={() => ((choices[i] = null), (cur = i))}>{tr('↺ Ändern')}</button>
      </div>
      {@const t = choices[i] === 'ours' ? p.ours : choices[i] === 'theirs' ? p.theirs : choices[i] === 'custom' ? (customText[i] ?? '') : p.ours + p.theirs}
      {#if t}
        {#each lines(t) as l, k (k)}<div class="dl picked"><span class="tx">{l}</span></div>{/each}
      {/if}
    {:else}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="cf-bar cf-head" class:current={cur === i} data-block={i} onclick={() => (cur = i)}>
        <span class="cf-ours">{tr('◀ unsere · {oursLabel}', { oursLabel: p.oursLabel })}</span>
        <span class="spacer"></span>
        {#if trivials[i]}
          <button class="btn small good" onclick={() => takeTrivial(i)} title={tr('Ohne Entscheidung lösbar (t)')}>{tr('≡ Trivial: {kind}', { kind: TRIVIAL_LABEL[trivials[i]!.kind] })}</button>
        {/if}
        {#if onSuggestBlock}
          <button
            class="btn small ai"
            disabled={blockAi[i]?.loading}
            onclick={() => suggestOne(i, p.ours, p.theirs, p.base ?? stages?.base ?? null)}
          >
            {#if blockAi[i]?.loading}<span class="spin"></span>{:else}{tr('✨ Block erklären')}{/if}
          </button>
        {/if}
        <button class="btn small" onclick={() => choose(i, 'ours')} title="1">{tr('Unsere übernehmen')}</button>
        <button class="btn small" onclick={() => choose(i, 'theirs')} title="2">{tr('Deren übernehmen')}</button>
        <button class="btn small" onclick={() => choose(i, 'both')} title="3">{tr('Beide')}</button>
      </div>
      {#if context?.blocks[blockNo[i]]?.ours.length}<div class="cf-ctxrow cf-ctxrow-ours">{@render ctxLine(context.blocks[blockNo[i]].ours)}</div>{/if}
      {#if blockAi[i]?.text || blockAi[i]?.code}
        <div class="cf-ai-block">
          {#if blockAi[i].text}<div class="cf-ai-exp">{blockAi[i].text}</div>{/if}
          {#if blockAi[i].code !== null}
            <div class="cf-ai-actions">
              <button
                class="btn small primary"
                onclick={() => {
                  customText = { ...customText, [i]: blockAi[i].code! }
                  choose(i, 'custom')
                }}
              >
                {tr('KI-Lösung für diesen Block übernehmen')}
              </button>
            </div>
          {/if}
        </div>
      {/if}
      {#each lines(p.ours) as l, k (k)}<div class="dl ours"><span class="tx">{l}</span></div>{/each}
      {#if p.base !== undefined}
        <div class="cf-mid"><span class="dim">{tr('◆ Basis (Original)')}</span></div>
        {#each lines(p.base) as l, k (k)}<div class="dl"><span class="tx dim">{l}</span></div>{/each}
      {/if}
      <div class="cf-mid"><span class="cf-theirs">{tr('▶ deren · {theirsLabel}', { theirsLabel: p.theirsLabel })}</span>{@render ctxLine(context?.blocks[blockNo[i]]?.theirs)}</div>
      {#each lines(p.theirs) as l, k (k)}<div class="dl theirs"><span class="tx">{l}</span></div>{/each}
    {/if}
  {/each}
  {/if}
</div>


{#snippet ctxLine(refs: CommitRef[] | undefined)}
  {#if refs?.length}
    <span class="cf-ctx">
      {#each refs as c, n (c.hash)}
        {#if n > 0}<span class="dim">,</span>{/if}
        <span class="cf-commit" title={`${c.subject}\n${who(c)}`}>
          <span class="dim">{who(c)}</span>
          <span class="cf-subj">{c.subject}</span>
          {#if c.pr && prUrl?.(c.pr) && onOpenUrl}
            {@const url = prUrl(c.pr)!}
            <button class="link" onclick={(e) => (e.stopPropagation(), onOpenUrl(url))}>#{c.pr}</button>
          {/if}
        </span>
      {/each}
    </span>
  {/if}
{/snippet}

<style>
  .cf-head { cursor: default }
  .cf-head.current { box-shadow: inset 3px 0 0 var(--acc); background: var(--hover) }
  .cf-keys { font-size: 11px; white-space: nowrap }
  .cf-ctx { display: inline-flex; gap: 6px; min-width: 0; overflow: hidden; font-size: 11.5px; margin-left: 10px; font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif }
  .cf-ctxrow { padding: 0 12px 3px 2px; background: var(--cf-bar); white-space: nowrap; overflow: hidden }
  .cf-head.current + .cf-ctxrow { box-shadow: inset 3px 0 0 var(--acc); background: var(--hover) }
  .cf-commit { display: inline-flex; gap: 6px; white-space: nowrap; min-width: 0 }
  .cf-subj { overflow: hidden; text-overflow: ellipsis; max-width: 360px }
  .cf-lock { color: var(--text); gap: 10px }
  .cf-lock code { font-size: 11px }
  .link { background: none; border: 0; padding: 0; color: var(--acc); cursor: pointer; font: inherit }
  .link:hover { text-decoration: underline }
</style>
