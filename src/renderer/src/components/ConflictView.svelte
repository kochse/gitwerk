<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { CommitRef, ConflictContext, ConflictStages } from '../../../shared/types'
  import { lockfileTool, parseConflicts, trivialResolution, type Choice, type ConflictKind, type TrivialKind } from '../conflict'
  import { checkResolved, type Issue } from '../../../shared/mergecheck.ts'
  import { relTime } from '../util'
  import { blockWordSpans, type Span } from '../diff'
  import { prefs } from '../prefs.svelte'
  import { langFor, tokenize } from '../highlight'

  interface Props {
    path: string
    load: () => Promise<string>
    loadStages?: () => Promise<ConflictStages>
    /** `note` says how the blocks were resolved (for the merge commit message) */
    onSave: (content: string, note?: string) => Promise<boolean>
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
    /** the file is still unmerged but has no markers: Claude Code (or someone) resolved it */
    resolvedBy?: string | null
    /** puts the conflict markers back (discards the outside resolution) */
    onRestore?: () => void
    /** git rerere put a resolution from earlier into this file */
    reused?: boolean
  }
  let {
    path,
    load,
    loadStages,
    onSave,
    onTake,
    onClose,
    onSuggest,
    onSuggestBlock,
    loadContext,
    prUrl,
    onOpenUrl,
    onNextFile,
    onRegenerate,
    resolvedBy,
    onRestore,
    reused = false
  }: Props = $props()

  const lockTool = $derived(lockfileTool(path))
  let context = $state.raw<ConflictContext | null>(null)
  /** index (into parts) of the block the keys act on */
  let cur = $state(-1)
  let root = $state<HTMLElement | null>(null)

  const TRIVIAL_LABEL: Record<TrivialKind, string> = {
    get same() {
      return tr('auf beiden Seiten gleich')
    },
    get whitespace() {
      return tr('nur Leerraum')
    },
    get imports() {
      return tr('nur Imports')
    }
  }

  const lang = $derived(langFor(path))

  const KIND_LABEL: Record<ConflictKind, string> = {
    get 'both-changed'() {
      return tr('Beide Seiten haben diese Zeilen geändert')
    },
    get 'both-added'() {
      return tr('Beide Seiten haben an derselben Stelle etwas eingefügt')
    },
    get 'deleted-ours'() {
      return tr('Unsere Seite hat diese Zeilen gelöscht, die eingehende hat sie geändert')
    },
    get 'deleted-theirs'() {
      return tr('Die eingehende Seite hat diese Zeilen gelöscht, unsere hat sie geändert')
    }
  }
  /** blocks whose merge base is shown */
  let baseOpen = $state<Record<number, boolean>>({})

  /** what the check before saving found; saving waits for "save anyway" */
  let pending = $state<{ text: string; note?: string; issues: Issue[]; next: () => void } | null>(null)

  /** one line per finding; marker lines are grouped */
  function issueLines(issues: Issue[]): string[] {
    const markers = issues.filter((i) => i.kind === 'markers').map((i) => i.line)
    const out: string[] = []
    if (markers.length) out.push(tr('Konfliktmarker übrig (Zeile {lines})', { lines: markers.join(', ') }))
    for (const i of issues) {
      const line = i.line ?? 0
      const detail = i.detail ?? ''
      if (i.kind === 'json')
        out.push(
          i.line
            ? tr('Zeile {line}: kein gültiges JSON mehr – {detail}', { line, detail })
            : tr('Kein gültiges JSON mehr – {detail}', { detail })
        )
      else if (i.kind === 'duplicate-key')
        out.push(tr('Zeile {line}: Schlüssel „{detail}“ steht jetzt doppelt im selben Objekt', { line, detail }))
      else if (i.kind === 'duplicate-import') out.push(tr('Zeile {line}: Import steht jetzt doppelt – {detail}', { line, detail }))
      else if (i.kind === 'duplicate-decl')
        out.push(tr('Zeile {line}: „{detail}“ ist jetzt zweimal deklariert, vermutlich durch „Beide“', { line, detail }))
      else if (i.kind === 'brackets')
        out.push(tr('Klammern {detail} gehen nicht mehr auf, obwohl beide Seiten ausgeglichen waren', { detail }))
    }
    return out
  }

  /** saves after checking the result; with findings it asks first */
  async function checkedSave(text: string, note: string | undefined, next: () => void, force = false) {
    if (!force) {
      const issues = checkResolved(path, text, { ours: stages?.ours ?? null, theirs: stages?.theirs ?? null })
      if (issues.length) {
        pending = { text, note, issues, next }
        return
      }
    }
    pending = null
    saving = true
    try {
      if (await onSave(text, note)) next()
    } finally {
      saving = false
    }
  }

  let mode = $state<'blocks' | 'threeway'>('blocks')
  let showBase = $state(false)
  let stages = $state<ConflictStages | null>(null)
  let resultText = $state('')

  let suggestion = $state<string | null>(null)
  let suggesting = $state(false)

  let blockAi = $state<Record<number, { loading: boolean; text: string | null; code: string | null }>>({})
  let customText = $state<Record<number, string>>({})
  /** where a custom block text came from */
  let origin = $state<Record<number, 'ai' | 'manual' | 'trivial'>>({})
  /** blocks open for editing, with the draft text */
  let editing = $state<Record<number, string>>({})
  /** the whole file came from outside (Claude Code) and was taken as is */
  let outside = $state(false)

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
    const note = outside
      ? reused
        ? tr('frühere Lösung (git rerere)')
        : tr('von {who} gelöst', { who: resolvedBy ?? 'Claude Code' })
      : tr('KI-Vorschlag für die ganze Datei')
    await checkedSave(suggestion, note, () => (onNextFile ?? onClose)())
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
    origin = {}
    editing = {}
    outside = false
    pending = null
    baseOpen = {}
    context = null
    cur = -1
    loadContext?.()
      .then((c) => (context = c))
      .catch(() => {})
    const loader = loadStages ? loadStages().then((s) => ((stages = s), s.content)) : load()
    loader
      .then((c) => {
        content = c
        resultText = c
        choices = parseConflicts(c).map(() => null)
        cur = nextOpen(-1)
        // still unmerged, but nobody left markers: show the result for review
        if (resolvedBy && !/^<{7}/m.test(c)) {
          suggestion = c
          outside = true
        }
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
    origin = { ...origin, [i]: 'trivial' }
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
  /** opens a block for editing: a resolved one with its result, an open one with both sides */
  function edit(i: number) {
    const p = parts[i]
    if (!p || p.kind !== 'conflict') return
    const c = choices[i]
    const text = c === 'custom' ? (customText[i] ?? '') : c === 'ours' ? p.ours : c === 'theirs' ? p.theirs : p.ours + p.theirs
    editing = { ...editing, [i]: text }
    cur = i
    queueMicrotask(() => {
      const ta = root?.querySelector<HTMLTextAreaElement>(`textarea[data-edit="${i}"]`)
      ta?.focus()
    })
  }
  function cancelEdit(i: number) {
    const { [i]: _, ...rest } = editing
    editing = rest
  }
  function commitEdit(i: number) {
    let text = editing[i]
    if (text === undefined) return
    if (text && !text.endsWith('\n')) text += '\n'
    customText = { ...customText, [i]: text }
    origin = { ...origin, [i]: 'manual' }
    cancelEdit(i)
    choose(i, 'custom')
  }
  function editKey(e: KeyboardEvent, i: number) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      cancelEdit(i)
    } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      e.stopPropagation()
      commitEdit(i)
    }
  }
  const rows = (t: string) => Math.min(30, Math.max(3, lines(t).length + 1))

  /** word-level highlighting per block: [ours lines, theirs lines] */
  const words = $derived(
    parts.map((p) => (p.kind === 'conflict' && prefs.wordDiff ? blockWordSpans(lines(p.ours), lines(p.theirs)) : null))
  )

  /** how this file was resolved, for the merge commit message */
  function note(): string {
    const n = { ours: 0, theirs: 0, both: 0, manual: 0, ai: 0, trivial: 0 }
    parts.forEach((p, i) => {
      if (p.kind !== 'conflict') return
      const c = choices[i]
      if (c === 'custom') n[origin[i] ?? 'ai']++
      else if (c) n[c]++
    })
    const out: string[] = []
    if (n.ours) out.push(tr('{n}× unsere', { n: n.ours }))
    if (n.theirs) out.push(tr('{n}× deren', { n: n.theirs }))
    if (n.both) out.push(tr('{n}× beide', { n: n.both }))
    if (n.manual) out.push(tr('{n}× von Hand', { n: n.manual }))
    if (n.ai) out.push(tr('{n}× KI', { n: n.ai }))
    if (n.trivial) out.push(tr('{n}× trivial', { n: n.trivial }))
    return out.join(', ')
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
    if (mode !== 'blocks' || suggestion !== null || pending || e.metaKey || e.ctrlKey || e.altKey) return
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
    } else if (k === 'e' && cur >= 0) edit(cur)
    else if (k === 'Enter' && total > 0 && done === total && !saving) save()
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
    const out = mode === 'threeway' ? resultText : buildResolved()
    await checkedSave(out, mode === 'threeway' ? tr('im 3-Wege-Editor') : note(), () => (onNextFile ?? onClose)())
  }

  /** the merge base of block i: from diff3 markers in the file, else as git computed it for the context */
  const blockBase = (i: number): string | null => {
    const p = parts[i]
    if (!p || p.kind !== 'conflict') return null
    return p.base ?? context?.blocks[blockNo[i]]?.base ?? null
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="diff mono conflict" bind:this={root}>
  <div class="dh">
    <span class="dh-title">{path}</span>
    <span class="dh-sub">{tr('Konflikt')}</span>
    {#if mode === 'blocks' && total > 0}<span class="dim">{tr('{done} von {total} gelöst', { done, total })}</span>{/if}
    {#if mode === 'blocks' && total > 0}
      <span
        class="cf-keys dim"
        title={tr(
          '1 unsere · 2 deren · 3 beide · e bearbeiten · t trivial übernehmen · n/p nächster/vorheriger Block · Enter speichern, wenn alles gelöst ist'
        )}>{tr('Tasten 1·2·3·e · n/p')}</span
      >
    {/if}
    <span class="spacer"></span>
    {#if mode === 'blocks' && openTrivial > 0 && suggestion === null}
      <button
        class="btn small good"
        onclick={takeAllTrivial}
        title={tr('Gleiche Änderung auf beiden Seiten, nur Leerraum oder nur Imports')}
        >{tr('≡ Triviale übernehmen ({n})', { n: openTrivial })}</button
      >
    {/if}
    <button class="btn small" class:on={mode === 'blocks'} onclick={() => switchMode('blocks')}>{tr('☰ Blöcke')}</button>
    <button class="btn small" class:on={mode === 'threeway'} onclick={() => switchMode('threeway')}>{tr('◫ 3-Wege')}</button>
    {#if stages?.base !== null && stages?.base !== undefined}
      <button
        class="btn small"
        class:on={showBase}
        onclick={() => (showBase = !showBase)}
        title={tr('Gemeinsamen Vorfahren (Merge-Base) anzeigen')}>{tr('Basis')}</button
      >
    {/if}
    {#if onSuggest && suggestion === null}
      <button
        class="btn small ai"
        disabled={suggesting || total === 0}
        onclick={suggest}
        title={tr('Claude schlägt eine zusammengeführte Fassung der ganzen Datei vor')}
      >
        {#if suggesting}<span class="spin"></span> {tr('Denke nach…')}{:else}{tr('✨ KI-Vorschlag')}{/if}
      </button>
    {/if}
    <button class="btn small" onclick={() => onTake('ours')} title={tr('Die Datei komplett aus dem aktuellen Branch übernehmen')}
      >{tr('Ganz: unsere')}</button
    >
    <button class="btn small" onclick={() => onTake('theirs')} title={tr('Die Datei komplett aus dem eingehenden Branch übernehmen')}
      >{tr('Ganz: deren')}</button
    >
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

  {#if pending}
    <div class="cf-check" role="alert">
      <div class="cf-check-head">
        <b>{tr('⚠ Vor dem Speichern aufgefallen')}</b>
        <span class="spacer"></span>
        <button class="btn small" onclick={() => (pending = null)}>{tr('Zurück zum Bearbeiten')}</button>
        <button
          class="btn small danger"
          disabled={saving}
          onclick={() => pending && checkedSave(pending.text, pending.note, pending.next, true)}>{tr('Trotzdem speichern')}</button
        >
      </div>
      <ul>
        {#each issueLines(pending.issues) as l, k (k)}<li>{l}</li>{/each}
      </ul>
    </div>
  {/if}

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
      <span
        >{outside && reused
          ? tr('↻ Wie beim letzten Mal gelöst (git rerere) – prüfen, bei Bedarf bearbeiten und übernehmen')
          : outside
            ? tr('✨ Von {who} gelöst – prüfen, bei Bedarf bearbeiten und übernehmen', { who: resolvedBy ?? 'Claude Code' })
            : tr('✨ Vorschlag von Claude – vor dem Übernehmen prüfen und bei Bedarf bearbeiten')}</span
      >
      <span class="spacer"></span>
      {#if outside && onRestore}
        <button
          class="btn small"
          onclick={onRestore}
          title={reused
            ? tr('Die Konfliktmarker wiederherstellen und die gemerkte Lösung vergessen')
            : tr('Die Konfliktmarker wiederherstellen und selbst lösen')}>{tr('Verwerfen')}</button
        >
      {:else}
        <button class="btn small" onclick={() => (suggestion = null)}>{tr('Verwerfen')}</button>
      {/if}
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
          {#if hasMarkersInResult}<span class="tw-warn">{tr('Noch Konfliktmarker vorhanden')}</span>{:else}<span class="tw-ok"
              >✓ {tr('Bereit')}</span
            >{/if}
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
      {:else if editing[i] !== undefined}
        <div class="cf-bar cf-head current" data-block={i}>
          <span>{tr('✎ Block bearbeiten')}</span>
          <span class="dim cf-keys">{tr('⌘↩ übernehmen · Esc abbrechen')}</span>
          <span class="spacer"></span>
          <button class="btn small" onclick={() => cancelEdit(i)}>{tr('Abbrechen')}</button>
          <button class="btn small primary" onclick={() => commitEdit(i)}>{tr('Übernehmen')}</button>
        </div>
        <textarea
          class="cf-edit mono"
          data-edit={i}
          rows={rows(editing[i])}
          spellcheck="false"
          bind:value={editing[i]}
          onkeydown={(e) => editKey(e, i)}></textarea>
      {:else if choices[i]}
        <div class="cf-bar resolved" data-block={i}>
          <span
            >✓ {choices[i] === 'ours'
              ? tr('unsere ({oursLabel})', { oursLabel: p.oursLabel })
              : choices[i] === 'theirs'
                ? tr('deren ({theirsLabel})', { theirsLabel: p.theirsLabel })
                : choices[i] === 'custom'
                  ? origin[i] === 'trivial' && trivials[i]
                    ? tr('trivial: {kind}', { kind: TRIVIAL_LABEL[trivials[i]!.kind] })
                    : origin[i] === 'manual'
                      ? tr('von Hand bearbeitet')
                      : tr('KI-Vorschlag')
                  : tr('beide')}</span
          >
          <span class="spacer"></span>
          <button class="btn small" onclick={() => edit(i)} title={tr('Ergebnis dieses Blocks bearbeiten')}>{tr('✎ Bearbeiten')}</button>
          <button class="btn small" onclick={() => ((choices[i] = null), (cur = i))}>{tr('↺ Ändern')}</button>
        </div>
        {@const t =
          choices[i] === 'ours'
            ? p.ours
            : choices[i] === 'theirs'
              ? p.theirs
              : choices[i] === 'custom'
                ? (customText[i] ?? '')
                : p.ours + p.theirs}
        {#if t}
          {#each lines(t) as l, k (k)}<div class="dl picked"><span class="tx">{@render hi(l)}</span></div>{/each}
        {/if}
      {:else}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="cf-bar cf-head" class:current={cur === i} data-block={i} onclick={() => (cur = i)}>
          <span class="cf-ours">{tr('◀ unsere · {oursLabel}', { oursLabel: p.oursLabel })}</span>
          <span class="spacer"></span>
          {#if trivials[i]}
            <button class="btn small good" onclick={() => takeTrivial(i)} title={tr('Ohne Entscheidung lösbar (t)')}
              >{tr('≡ Trivial: {kind}', { kind: TRIVIAL_LABEL[trivials[i]!.kind] })}</button
            >
          {/if}
          {#if onSuggestBlock}
            <button
              class="btn small ai"
              disabled={blockAi[i]?.loading}
              onclick={() => suggestOne(i, p.ours, p.theirs, blockBase(i) ?? stages?.base ?? null)}
            >
              {#if blockAi[i]?.loading}<span class="spin"></span>{:else}{tr('✨ Block erklären')}{/if}
            </button>
          {/if}
          <button class="btn small" onclick={() => choose(i, 'ours')} title="1">{tr('Unsere übernehmen')}</button>
          <button class="btn small" onclick={() => choose(i, 'theirs')} title="2">{tr('Deren übernehmen')}</button>
          <button class="btn small" onclick={() => choose(i, 'both')} title="3">{tr('Beide')}</button>
          <button class="btn small" onclick={() => edit(i)} title={tr('Selbst zusammenführen (e)')}>{tr('✎ Bearbeiten')}</button>
        </div>
        {@const cx = context?.blocks[blockNo[i]]}
        {#if cx?.kind || (cx && cx.base !== null && p.base === undefined)}
          <div class="cf-ctxrow cf-why">
            {#if cx.kind}<span>{KIND_LABEL[cx.kind]}</span>{/if}
            {#if cx.base !== null && p.base === undefined}
              <button
                class="link"
                onclick={() => (baseOpen = { ...baseOpen, [i]: !baseOpen[i] })}
                title={tr('Was vor beiden Änderungen hier stand (Merge-Base)')}
                >{baseOpen[i] ? tr('◆ Basis ausblenden') : tr('◆ Basis zeigen')}</button
              >
            {/if}
          </div>
        {/if}
        {#if cx?.ours.length}<div class="cf-ctxrow cf-ctxrow-ours">
            {#if cx.oursFile}<span class="cf-file dim">{tr('Commits an der Datei:')}</span>{/if}{@render ctxLine(cx.ours)}
          </div>{/if}
        {#if blockAi[i]?.text || blockAi[i]?.code}
          <div class="cf-ai-block">
            {#if blockAi[i].text}<div class="cf-ai-exp">{blockAi[i].text}</div>{/if}
            {#if blockAi[i].code !== null}
              <div class="cf-ai-actions">
                <button
                  class="btn small primary"
                  onclick={() => {
                    customText = { ...customText, [i]: blockAi[i].code! }
                    origin = { ...origin, [i]: 'ai' }
                    choose(i, 'custom')
                  }}
                >
                  {tr('KI-Lösung für diesen Block übernehmen')}
                </button>
              </div>
            {/if}
          </div>
        {/if}
        {#each lines(p.ours) as l, k (k)}<div class="dl ours">
            <span class="tx"
              >{#if words[i]?.[0][k]?.some((s) => s.changed)}{@render wd(words[i]?.[0][k], l)}{:else}{@render hi(l)}{/if}</span
            >
          </div>{/each}
        {@const shownBase = p.base ?? (baseOpen[i] ? (cx?.base ?? null) : null)}
        {#if shownBase !== null}
          <div class="cf-mid"><span class="dim">{tr('◆ Basis (Original)')}</span></div>
          {#if shownBase}
            {#each lines(shownBase) as l, k (k)}<div class="dl"><span class="tx dim">{@render hi(l)}</span></div>{/each}
          {:else}
            <div class="dl"><span class="tx dim cf-nobase">{tr('(hier stand vorher nichts)')}</span></div>
          {/if}
        {/if}
        <div class="cf-mid">
          <span class="cf-theirs">{tr('▶ deren · {theirsLabel}', { theirsLabel: p.theirsLabel })}</span
          >{#if cx?.theirsFile && cx.theirs.length}<span class="cf-file dim">{tr('Commits an der Datei:')}</span>{/if}{@render ctxLine(
            cx?.theirs
          )}
        </div>
        {#each lines(p.theirs) as l, k (k)}<div class="dl theirs">
            <span class="tx"
              >{#if words[i]?.[1][k]?.some((s) => s.changed)}{@render wd(words[i]?.[1][k], l)}{:else}{@render hi(l)}{/if}</span
            >
          </div>{/each}
      {/if}
    {/each}
  {/if}
</div>

{#snippet wd(spans: Span[] | undefined, line: string)}
  {#if spans && spans.some((s) => s.changed)}{#each spans as s, n (n)}{#if s.changed}<span class="wd">{s.text}</span
        >{:else}{s.text}{/if}{/each}{:else}{line}{/if}
{/snippet}

{#snippet ctxLine(refs: CommitRef[] | undefined)}
  {#if refs?.length}
    <span class="cf-ctx">
      {#each refs as c, n (c.hash)}
        {#if n > 0}<span class="dim">,</span>{/if}
        <span class="cf-commit" title={`${c.subject}${c.body ? `\n\n${c.body}` : ''}\n\n${who(c)}`}>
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
  .cf-head {
    cursor: default;
  }
  .cf-head.current {
    box-shadow: inset 3px 0 0 var(--acc);
    background: var(--hover);
  }
  .cf-keys {
    font-size: 11px;
    white-space: nowrap;
  }
  .cf-ctx {
    display: inline-flex;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
    font-size: 11.5px;
    margin-left: 10px;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif;
  }
  .cf-ctxrow {
    padding: 0 12px 3px 2px;
    background: var(--cf-bar);
    white-space: nowrap;
    overflow: hidden;
  }
  .cf-head.current + .cf-ctxrow {
    box-shadow: inset 3px 0 0 var(--acc);
    background: var(--hover);
  }
  .cf-commit {
    display: inline-flex;
    gap: 6px;
    white-space: nowrap;
    min-width: 0;
  }
  .cf-subj {
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 360px;
  }
  .cf-lock {
    color: var(--text);
    gap: 10px;
  }
  .cf-lock code {
    font-size: 11px;
  }
  .dl.ours .wd {
    background: color-mix(in srgb, var(--ours-fg) 26%, transparent);
    border-radius: 3px;
    color: var(--text-strong);
  }
  .dl.theirs .wd {
    background: color-mix(in srgb, var(--theirs-fg) 26%, transparent);
    border-radius: 3px;
    color: var(--text-strong);
  }
  .cf-edit {
    display: block;
    width: 100%;
    box-sizing: border-box;
    resize: vertical;
    border: 0;
    border-left: 3px solid var(--acc);
    padding: 4px 12px;
    background: var(--panel);
    color: var(--text);
    font-size: inherit;
    line-height: inherit;
    outline: none;
  }
  .cf-why {
    display: flex;
    gap: 10px;
    align-items: baseline;
    font-size: 11.5px;
    color: var(--dim);
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif;
    padding-left: 12px;
  }
  .cf-head.current + .cf-why,
  .cf-head.current + .cf-why + .cf-ctxrow {
    box-shadow: inset 3px 0 0 var(--acc);
    background: var(--hover);
  }
  .cf-file {
    font-size: 11.5px;
    margin-left: 10px;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif;
  }
  .cf-nobase {
    font-style: italic;
  }
  .cf-check {
    margin: 8px 12px;
    padding: 8px 12px;
    border: 1px solid var(--warn-line);
    border-radius: 8px;
    background: var(--warn-bg);
    color: var(--warn-fg);
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif;
    font-size: 12.5px;
  }
  .cf-check-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .cf-check ul {
    margin: 6px 0 0;
    padding-left: 18px;
  }
  .cf-check li {
    margin: 2px 0;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--acc);
    cursor: pointer;
    font: inherit;
  }
  .link:hover {
    text-decoration: underline;
  }
</style>
