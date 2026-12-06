<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import type { PatchMode, ReviewFinding } from '../../../shared/types'
  import { changeDiffSize, DIFF_SIZE_MAX, DIFF_SIZE_MIN, prefs, setPref } from '../prefs.svelte'
  import {
    buildPatch,
    detectMovedLines,
    extractDiffSymbols,
    hunkLines,
    pairLines,
    parseDiff,
    sideBySide,
    wordDiff,
    type DiffLine,
    type Span
  } from '../diff'
  import { langFor, overlay, tokenize, type Piece } from '../highlight'

  interface Props {
    title: string
    subtitle?: string
    diff: string | null
    loading: boolean
    /** Enables hunk/line staging: 'unstaged' = working tree, 'staged' = index, 'untracked' = new file (stage only) */
    stageMode?: 'unstaged' | 'staged' | 'untracked' | null
    onPatch?: (patch: string, mode: PatchMode, what: string) => void
    onClose?: () => void
    /** opens history / blame of the file */
    onFileView?: (mode: 'history' | 'blame') => void
    /** opens the file in the editor */
    onEditor?: () => void
    /** review notes shown below the line of the new file they refer to */
    notes?: ReviewFinding[]
    /** scrolls to a line of the new file; `n` makes repeated jumps work */
    focus?: { line: number; n: number } | null
    /** the whole file is shown as context */
    expanded?: boolean
    /** asks for the whole file (true) or just the changes (false) */
    onExpand?: (full: boolean) => void
    /** ignore whitespace (-w) active */
    ignoreWhitespace?: boolean
    onToggleWhitespace?: () => void
    /** current context line count (default 3) */
    contextLines?: number
    onExpandContext?: () => void
  }
  let {
    title,
    subtitle,
    diff,
    loading,
    stageMode = null,
    onPatch,
    onClose,
    onFileView,
    onEditor,
    notes = [],
    focus = null,
    expanded = false,
    onExpand,
    ignoreWhitespace = false,
    onToggleWhitespace,
    contextLines = 3,
    onExpandContext
  }: Props = $props()

  const lang = $derived(langFor(title))

  const ICON = { error: '✕', warning: '⚠', info: 'ℹ' } as const
  const notesAt = $derived.by(() => {
    const m = new Map<number, ReviewFinding[]>()
    for (const n of notes) (m.get(n.line) ?? m.set(n.line, []).get(n.line)!).push(n)
    return m
  })
  let root: HTMLDivElement
  $effect(() => {
    const f = focus
    lines
    if (!f || !root) return
    requestAnimationFrame(() => {
      const el = root.querySelector(`[data-b="${f.line}"]`) as HTMLElement | null
      if (el) el.scrollIntoView({ block: 'center' })
    })
  })

  function jumpToIdx(idx: number) {
    const el = root?.querySelector(`[data-idx="${idx}"]`) as HTMLElement | null
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }

  /** Git LFS stores a small pointer file in git; the content lives on the LFS server. */
  const lfs = $derived.by(() => {
    if (!diff || !diff.includes('version https://git-lfs.github.com/spec/v1')) return null
    const sizes = [...diff.matchAll(/^([+-])size (\d+)$/gm)].map((m) => ({ side: m[1], size: Number(m[2]) }))
    return { before: sizes.find((x) => x.side === '-')?.size ?? null, after: sizes.find((x) => x.side === '+')?.size ?? null }
  })
  const kb = (n: number) => (n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

  const MAX_LINES = 5000
  const MIN_SIZE = DIFF_SIZE_MIN
  const MAX_SIZE = DIFF_SIZE_MAX
  const size = $derived(prefs.diffSize)
  const split = $derived(prefs.diffSplit)
  const toggleSplit = () => setPref('diffSplit', !prefs.diffSplit)
  const changeSize = changeDiffSize

  let showMoved = $state(true)
  const lines = $derived(diff ? parseDiff(diff) : [])
  const shown = $derived(lines.slice(0, MAX_LINES))
  const movedLines = $derived(detectMovedLines(shown))
  const symbols = $derived(extractDiffSymbols(shown))
  const canStage = $derived(!!stageMode && !!onPatch)
  const byIdx = $derived(new Map(lines.map((l) => [l.idx, l])))
  const pairs = $derived(pairLines(shown))
  const rows = $derived(split ? sideBySide(shown) : [])

  /** Hidden lines before each hunk header (old-file numbering), to offer expanding them. */
  const gaps = $derived.by(() => {
    const m = new Map<number, number>()
    let next = 1 // first old line not shown yet
    for (const l of lines) {
      if (l.kind === 'h') {
        const start = Number(/^@@+ -(\d+)/.exec(l.text)?.[1] ?? 0)
        if (start > next) m.set(l.idx, start - next)
      } else if (l.a !== undefined) next = l.a + 1
    }
    return m
  })

  /** Syntax tokens laid over the changed-word spans of a line (without its marker). */
  function pieces(l: DiffLine): Piece[] {
    const body = l.text.slice(1)
    const sp = l.kind === 'add' || l.kind === 'del' ? spans(l) : [{ text: body, changed: false }]
    return overlay(tokenize(body, lang), sp)
  }

  // ---- change navigation: minimap and n / p ----
  /** start of every run of added/removed lines, as an index into `shown` */
  const blocks = $derived.by(() => {
    const out: number[] = []
    shown.forEach((l, i) => {
      const ch = l.kind === 'add' || l.kind === 'del'
      const prev = shown[i - 1]
      if (ch && !(prev && (prev.kind === 'add' || prev.kind === 'del'))) out.push(i)
    })
    return out
  })
  /** colored marks for the minimap: runs of the same kind merged, positions in % */
  const marks = $derived.by(() => {
    const n = shown.length || 1
    const out: { top: number; h: number; kind: 'add' | 'del' }[] = []
    shown.forEach((l, i) => {
      if (l.kind !== 'add' && l.kind !== 'del') return
      const last = out[out.length - 1]
      const top = (i / n) * 100
      if (last && last.kind === l.kind && Math.abs(last.top + last.h - top) < 0.01) last.h += 100 / n
      else out.push({ top, h: 100 / n, kind: l.kind })
    })
    return out
  })
  let view = $state({ top: 0, h: 100 })
  /** the minimap only helps when the diff is longer than the view */
  let scrolls = $state(false)
  let headH = $state(40)
  function onScroll() {
    if (!root) return
    const { scrollTop, scrollHeight, clientHeight } = root
    view = { top: (scrollTop / scrollHeight) * 100, h: (clientHeight / scrollHeight) * 100 }
    scrolls = scrollHeight > clientHeight + 4
  }
  $effect(() => {
    lines
    split
    requestAnimationFrame(onScroll)
  })
  function jumpTo(fraction: number) {
    if (!root) return
    root.scrollTop = fraction * root.scrollHeight - root.clientHeight / 2
  }
  /** row element of a line of `shown` */
  const rowOf = (i: number) => root?.querySelector(`[data-i="${shown[i]?.idx}"]`) as HTMLElement | null
  /** the change the last n / p jumped to; quick repeats continue from it while the scroll is still running */
  let current = -1
  let lastStep = 0
  $effect(() => {
    lines
    current = -1
  })
  function step(dir: 1 | -1) {
    if (!root || blocks.length === 0) return
    const head = (root.querySelector('.dh') as HTMLElement | null)?.offsetHeight ?? 0
    const offset = head + 40 // a jump puts the change this far below the top
    const tops = blocks.map((i) => rowOf(i)?.offsetTop ?? 0)
    let k: number
    if (current >= 0 && Date.now() - lastStep < 1000) k = current + dir
    else {
      const y = root.scrollTop + offset
      k = dir === 1 ? tops.findIndex((t) => t > y + 2) : tops.findLastIndex((t) => t < y - 2)
      if (k === -1) k = dir === 1 ? blocks.length - 1 : 0
    }
    k = Math.max(0, Math.min(blocks.length - 1, k))
    current = k
    lastStep = Date.now()
    root.scrollTo({ top: Math.max(0, tops[k] - offset), behavior: 'smooth' })
  }
  function onKey(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'n' && e.key !== 'p')) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
    if (document.querySelector('.backdrop, .ctx')) return
    e.preventDefault()
    step(e.key === 'n' ? 1 : -1)
  }

  /** Text of a line without its +/- marker, split into changed / unchanged words where it has a partner. */
  function spans(l: DiffLine): Span[] {
    const body = l.text.slice(1)
    const other = pairs.get(l.idx)
    if (other === undefined || body.length > 1000 || !prefs.wordDiff) return [{ text: body, changed: false }]
    const o = byIdx.get(other)!.text.slice(1)
    const [a, b] = l.kind === 'del' ? wordDiff(body, o) : wordDiff(o, body)
    return l.kind === 'del' ? a : b
  }

  // Selected +/- lines (raw indices); cleared whenever the diff changes.
  const sel = new SvelteSet<number>()
  let anchor: number | null = null
  $effect(() => {
    diff
    untrack(() => sel.clear())
    anchor = null
  })

  // Drag-select: press on a line and move over others with the button held.
  // A plain click (no movement) still goes through toggle().
  let dragSel: 'add' | 'remove' | null = null
  let dragStart: number | null = null
  let moved = false
  function down(idx: number, e: MouseEvent) {
    if (e.button !== 0 || e.shiftKey) return
    e.preventDefault() // no text selection while dragging
    dragSel = sel.has(idx) ? 'remove' : 'add'
    dragStart = idx
    moved = false
  }
  function mark(idx: number) {
    if (dragSel === 'add') sel.add(idx)
    else sel.delete(idx)
  }
  function enter(idx: number, e: MouseEvent) {
    if (!dragSel || !(e.buttons & 1)) return (dragSel = dragStart = null)
    if (dragStart !== null) mark(dragStart) // the first line counts once the mouse moves on
    dragStart = null
    moved = true
    mark(idx)
    anchor = idx
  }

  function toggle(idx: number, e: MouseEvent) {
    if (moved) return void (moved = false) // the end of a drag, already handled
    if (e.shiftKey && anchor !== null) {
      const from = lines.findIndex((l) => l.idx === anchor)
      const to = lines.findIndex((l) => l.idx === idx)
      const [a, b] = from < to ? [from, to] : [to, from]
      for (const l of lines.slice(a, b + 1)) if (l.kind === 'add' || l.kind === 'del') sel.add(l.idx)
    } else if (sel.has(idx)) sel.delete(idx)
    else sel.add(idx)
    anchor = idx
  }

  function apply(idxs: Iterable<number>, mode: PatchMode, what: string) {
    if (!diff || !onPatch) return
    const patch = buildPatch(diff, new Set(idxs), mode !== 'stage')
    if (patch) onPatch(patch, mode, what)
  }

  const plural = (n: number) => (n === 1 ? tr('1 Zeile') : tr('{n} Zeilen', { n }))
</script>

<svelte:window onkeydown={onKey} onresize={onScroll} />

<div class="diff-wrap">
  <div class="diff mono" class:hl={!!lang} style:--diff-size="{size}px" bind:this={root} onscroll={onScroll}>
    <div class="dh" bind:offsetHeight={headH}>
      <span class="dh-title">{title}</span>
      {#if subtitle}<span class="dh-sub">{subtitle}</span>{/if}
      {#if loading}<span class="spin"></span>{/if}
      <span class="spacer"></span>
      {#if movedLines.size > 0}
        <button
          class="btn small"
          class:on={showMoved}
          onclick={() => (showMoved = !showMoved)}
          title={tr('Verschobene Code-Blöcke hervorheben')}
        >
          ⇄ {tr('{n} verschoben', { n: Math.floor(movedLines.size / 2) })}
        </button>
      {/if}
      {#if onToggleWhitespace}
        <button
          class="btn small"
          class:on={ignoreWhitespace}
          onclick={onToggleWhitespace}
          title={tr('Leerzeichen-Änderungen ignorieren (-w)')}
        >
          -w
        </button>
      {/if}
      {#if onExpandContext}
        <button class="btn small" onclick={onExpandContext} title={tr('Mehr Kontextzeilen um Änderungen laden')}>
          {contextLines > 3 ? tr('Kontext ({n})', { n: contextLines }) : tr('+ Kontext')}
        </button>
      {/if}
      {#if onEditor}
        <button class="btn small" onclick={onEditor} title={tr('Datei im eingestellten Editor öffnen')}>{tr('Im Editor öffnen')}</button>
      {/if}
      {#if onFileView}
        <button class="btn small" onclick={() => onFileView('history')} title={tr('Alle Commits dieser Datei')}>{tr('Historie')}</button>
        <button class="btn small" onclick={() => onFileView('blame')} title={tr('Wer welche Zeile zuletzt geändert hat')}
          >{tr('Blame')}</button
        >
      {/if}
      {#if blocks.length > 1}
        <span class="nav-btns">
          <button class="btn small" onclick={() => step(-1)} title={tr('Vorige Änderung (p)')}>↑</button>
          <button class="btn small" onclick={() => step(1)} title={tr('Nächste Änderung (n)')}>↓</button>
        </span>
      {/if}
      {#if onExpand && (gaps.size > 0 || expanded)}
        <button
          class="btn small"
          class:on={expanded}
          onclick={() => onExpand(!expanded)}
          title={expanded ? tr('Nur die Änderungen mit etwas Kontext zeigen') : tr('Die ganze Datei mit allen Änderungen zeigen')}
          >{expanded ? tr('⇕ Nur Änderungen') : tr('⇕ Ganze Datei')}</button
        >
      {/if}
      <button class="btn small" class:on={split} onclick={toggleSplit} title={tr('Alte und neue Fassung nebeneinander zeigen')}
        >{split ? tr('▥ Nebeneinander') : tr('☰ Untereinander')}</button
      >
      <span class="sizer" title={tr('Schriftgröße im Diff')}>
        <button class="btn small" onclick={() => changeSize(-1)} disabled={size <= MIN_SIZE}>A−</button>
        <span class="dim">{size}</span>
        <button class="btn small" onclick={() => changeSize(1)} disabled={size >= MAX_SIZE}>A+</button>
      </span>
      {#if onClose}
        <button class="btn small" onclick={onClose} title={tr('Zurück zum Verlauf (Esc)')}>{tr('✕ Schließen')}</button>
      {/if}
    </div>
    {#if symbols.length > 0}
      <div class="symbar">
        <span class="dim">{tr('Symbole:')}</span>
        {#each symbols as sym (sym.idx)}
          <button class="sym-chip" onclick={() => jumpToIdx(sym.idx)} title={sym.line ? `${sym.name} (:${sym.line})` : sym.name}>
            ƒ {sym.name}
          </button>
        {/each}
      </div>
    {/if}
    {#if canStage && sel.size > 0}
      <div class="selbar">
        <span>{tr('{p0} ausgewählt', { p0: plural(sel.size) })}</span>
        <span class="spacer"></span>
        {#if stageMode === 'unstaged' || stageMode === 'untracked'}
          {#if stageMode === 'unstaged'}<button class="btn small danger" onclick={() => apply(sel, 'discard', plural(sel.size))}
              >{tr('Zeilen verwerfen')}</button
            >{/if}
          <button class="btn small primary" onclick={() => apply(sel, 'stage', plural(sel.size))}>{tr('Zeilen stagen')}</button>
        {:else}
          <button class="btn small primary" onclick={() => apply(sel, 'unstage', plural(sel.size))}>{tr('Zeilen unstagen')}</button>
        {/if}
        <button class="btn small" onclick={() => sel.clear()}>{tr('Auswahl aufheben')}</button>
      </div>
    {/if}
    {#if lfs}
      <div class="lfs-note">
        <b>{tr('Git-LFS-Datei')}</b>
        {tr('– Git speichert nur einen Zeiger; der Inhalt liegt im LFS-Speicher.')}
        {#if lfs.before !== null && lfs.after !== null}{tr('Größe {p0} → {p1}', {
            p0: kb(lfs.before),
            p1: kb(lfs.after)
          })}{:else if lfs.after !== null}{tr('Größe {p0}', { p0: kb(lfs.after) })}{/if}
      </div>
    {/if}
    {#each notesAt.get(0) ?? [] as n, k (k)}
      <div class="note sev-{n.severity}"><span class="sev">{ICON[n.severity]}</span>{n.message}</div>
    {/each}
    {#snippet noteRows(b: number | null | undefined)}
      {#if b != null && notesAt.has(b)}
        {#each notesAt.get(b)! as n, k (k)}
          <div class="note sev-{n.severity}"><span class="sev">{ICON[n.severity]}</span>{n.message}</div>
        {/each}
      {/if}
    {/snippet}
    {#if diff !== null && lines.length === 0}
      <div class="empty">{tr('Keine Textänderungen')}</div>
    {/if}
    {#snippet text(l: DiffLine)}
      <span class="tx"
        >{#if l.kind === 'add' || l.kind === 'del' || l.kind === 'ctx'}<span class="mk">{l.text[0] ?? ' '}</span
          >{#each pieces(l) as pc, k (k)}<span class:wd={pc.changed} class={pc.kind ? 'sy-' + pc.kind : undefined}>{pc.text}</span
            >{/each}{:else}{l.text}{/if}</span
      >
    {/snippet}
    {#snippet hunkActs(l: DiffLine)}
      <span class="hunk-acts">
        {#if stageMode === 'unstaged' || stageMode === 'untracked'}
          {#if stageMode === 'unstaged'}<button
              class="btn small danger"
              onclick={() => apply(hunkLines(lines, l.hunk), 'discard', tr('Hunk'))}>{tr('Hunk verwerfen')}</button
            >{/if}
          <button class="btn small" onclick={() => apply(hunkLines(lines, l.hunk), 'stage', tr('Hunk'))}>{tr('Hunk stagen')}</button>
        {:else}
          <button class="btn small" onclick={() => apply(hunkLines(lines, l.hunk), 'unstage', tr('Hunk'))}>{tr('Hunk unstagen')}</button>
        {/if}
      </span>
    {/snippet}
    {#snippet cell(l: DiffLine | null, side: 'a' | 'b')}
      {#if !l}
        <div class="sx-cell empty-cell"></div>
      {:else}
        {@const pick = canStage && (l.kind === 'add' || l.kind === 'del')}
        {@const isMoved = showMoved && movedLines.has(l.idx)}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          class="sx-cell dl {l.kind === 'ctx' ? '' : l.kind}"
          data-idx={l.idx}
          class:moved={isMoved}
          class:pickable={pick}
          class:picked={pick && sel.has(l.idx)}
          onclick={(e) => pick && toggle(l.idx, e)}
          onmousedown={(e) => pick && down(l.idx, e)}
          onmouseenter={(e) => pick && enter(l.idx, e)}
        >
          <span class="ln">{side === 'a' ? (l.a ?? '') : (l.b ?? '')}</span>
          {@render text(l)}
        </div>
      {/if}
    {/snippet}

    {#if split}
      {#each rows as r, i (i)}
        {#if r.kind === 'full'}
          {#if r.line.kind === 'h' && gaps.has(r.line.idx) && onExpand}
            <button class="dl gap" onclick={() => onExpand(true)} title={tr('Ganze Datei zeigen')}>
              <span class="tx"
                >⋯ {gaps.get(r.line.idx) === 1
                  ? tr('1 Zeile ausgeblendet – aufklappen')
                  : tr('{n} Zeilen ausgeblendet – aufklappen', { n: gaps.get(r.line.idx) })}</span
              >
            </button>
          {/if}
          {#if !(r.line.kind === 'h' && expanded)}
            <div class="dl {r.line.kind}" data-idx={r.line.idx}>
              {#if r.line.kind === 'h' && canStage}{@render hunkActs(r.line)}{/if}
              <span class="tx">{r.line.text}</span>
            </div>
          {/if}
        {:else}
          <div class="sx-row" data-b={r.right?.b} data-i={r.left?.idx ?? r.right?.idx}>
            {@render cell(r.left, 'a')}
            {@render cell(r.right, 'b')}
          </div>
          {@render noteRows(r.right?.b)}
        {/if}
      {/each}
    {:else}
      {#each shown as l (l.idx)}
        {@const isMoved = showMoved && movedLines.has(l.idx)}
        {#if l.kind === 'h' && gaps.has(l.idx) && onExpand}
          <button class="dl gap" onclick={() => onExpand(true)} title={tr('Ganze Datei zeigen')}>
            <span class="tx"
              >⋯ {gaps.get(l.idx) === 1
                ? tr('1 Zeile ausgeblendet – aufklappen')
                : tr('{n} Zeilen ausgeblendet – aufklappen', { n: gaps.get(l.idx) })}</span
            >
          </button>
        {/if}
        {#if l.kind === 'h' && canStage && !expanded}
          <div class="dl h" data-idx={l.idx}>
            {@render hunkActs(l)}
            <span class="tx">{l.text}</span>
          </div>
        {:else if l.kind === 'h' && expanded}
          <!-- the whole file is one hunk; its header says nothing -->
        {:else if canStage && (l.kind === 'add' || l.kind === 'del')}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div
            class="dl {l.kind} pickable"
            data-idx={l.idx}
            data-b={l.b}
            data-i={l.idx}
            class:moved={isMoved}
            class:picked={sel.has(l.idx)}
            onclick={(e) => toggle(l.idx, e)}
            onmousedown={(e) => down(l.idx, e)}
            onmouseenter={(e) => enter(l.idx, e)}
            title={tr('Klicken zum Auswählen, ziehen oder Shift-Klick für einen Bereich')}
          >
            <span class="ln">{l.a ?? ''}</span>
            <span class="ln">{l.b ?? ''}</span>
            {@render text(l)}
          </div>
          {#if l.kind === 'add'}{@render noteRows(l.b)}{/if}
        {:else}
          <div
            class="dl {l.kind === 'ctx' ? '' : l.kind}"
            data-idx={l.idx}
            data-b={l.kind === 'del' ? undefined : l.b}
            data-i={l.idx}
            class:moved={isMoved}
          >
            <span class="ln">{l.a ?? ''}</span>
            <span class="ln">{l.b ?? ''}</span>
            {@render text(l)}
          </div>
          {#if l.kind !== 'del'}{@render noteRows(l.b)}{/if}
        {/if}
      {/each}
    {/if}
    {#if lines.length > MAX_LINES}
      <div class="empty">{tr('… {p0} weitere Zeilen ausgeblendet', { p0: lines.length - MAX_LINES })}</div>
    {/if}
  </div>
  {#if marks.length > 0 && scrolls}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class="minimap"
      style:top="{headH}px"
      title={tr('Übersicht der Änderungen – klicken zum Springen')}
      onmousedown={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        jumpTo((e.clientY - r.top) / r.height)
      }}
    >
      {#each marks as m, i (i)}<span class="mm-{m.kind}" style:top="{m.top}%" style:height="max(2px, {m.h}%)"></span>{/each}
      <span class="mm-view" style:top="{view.top}%" style:height="{view.h}%"></span>
    </div>
  {/if}
</div>
