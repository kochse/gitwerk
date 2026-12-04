<script lang="ts">
  import { untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import type { PatchMode } from '../../../shared/types'
  import { buildPatch, hunkLines, pairLines, parseDiff, sideBySide, wordDiff, type DiffLine, type Span } from '../diff'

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
  }
  let { title, subtitle, diff, loading, stageMode = null, onPatch, onClose, onFileView }: Props = $props()

  const MAX_LINES = 5000
  const SIZE_KEY = 'gitwerk.diffFontSize'
  const MIN_SIZE = 10
  const MAX_SIZE = 24

  function loadSize(): number {
    const n = Number(localStorage.getItem(SIZE_KEY))
    return n >= MIN_SIZE && n <= MAX_SIZE ? n : 13
  }

  let size = $state(loadSize())
  const SPLIT_KEY = 'gitwerk.diffSplit'
  let split = $state(localStorage.getItem(SPLIT_KEY) === '1')
  function toggleSplit() {
    split = !split
    localStorage.setItem(SPLIT_KEY, split ? '1' : '0')
  }
  function changeSize(delta: number) {
    size = Math.min(MAX_SIZE, Math.max(MIN_SIZE, size + delta))
    localStorage.setItem(SIZE_KEY, String(size))
  }

  const lines = $derived(diff ? parseDiff(diff) : [])
  const shown = $derived(lines.slice(0, MAX_LINES))
  const canStage = $derived(!!stageMode && !!onPatch)
  const byIdx = $derived(new Map(lines.map((l) => [l.idx, l])))
  const pairs = $derived(pairLines(shown))
  const rows = $derived(split ? sideBySide(shown) : [])

  /** Text of a line without its +/- marker, split into changed / unchanged words where it has a partner. */
  function spans(l: DiffLine): Span[] {
    const body = l.text.slice(1)
    const other = pairs.get(l.idx)
    if (other === undefined || body.length > 1000) return [{ text: body, changed: false }]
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

  const plural = (n: number) => (n === 1 ? '1 Zeile' : `${n} Zeilen`)
</script>

<div class="diff mono" style:--diff-size="{size}px">
  <div class="dh">
    <span class="dh-title">{title}</span>
    {#if subtitle}<span class="dh-sub">{subtitle}</span>{/if}
    {#if loading}<span class="spin"></span>{/if}
    <span class="spacer"></span>
    {#if onFileView}
      <button class="btn small" onclick={() => onFileView('history')} title="Alle Commits dieser Datei">Historie</button>
      <button class="btn small" onclick={() => onFileView('blame')} title="Wer welche Zeile zuletzt geändert hat">Blame</button>
    {/if}
    <button class="btn small" class:on={split} onclick={toggleSplit} title="Alte und neue Fassung nebeneinander zeigen">{split ? '▥ Nebeneinander' : '☰ Untereinander'}</button>
    <span class="sizer" title="Schriftgröße im Diff">
      <button class="btn small" onclick={() => changeSize(-1)} disabled={size <= MIN_SIZE}>A−</button>
      <span class="dim">{size}</span>
      <button class="btn small" onclick={() => changeSize(1)} disabled={size >= MAX_SIZE}>A+</button>
    </span>
    {#if onClose}
      <button class="btn small" onclick={onClose} title="Zurück zum Verlauf (Esc)">✕ Schließen</button>
    {/if}
  </div>
  {#if canStage && sel.size > 0}
    <div class="selbar">
      <span>{plural(sel.size)} ausgewählt</span>
      <span class="spacer"></span>
      {#if stageMode === 'unstaged' || stageMode === 'untracked'}
        {#if stageMode === 'unstaged'}<button class="btn small danger" onclick={() => apply(sel, 'discard', plural(sel.size))}>Zeilen verwerfen</button>{/if}
        <button class="btn small primary" onclick={() => apply(sel, 'stage', plural(sel.size))}>Zeilen stagen</button>
      {:else}
        <button class="btn small primary" onclick={() => apply(sel, 'unstage', plural(sel.size))}>Zeilen unstagen</button>
      {/if}
      <button class="btn small" onclick={() => sel.clear()}>Auswahl aufheben</button>
    </div>
  {/if}
  {#if diff !== null && lines.length === 0}
    <div class="empty">Keine Textänderungen</div>
  {/if}
  {#snippet text(l: DiffLine)}
    <span class="tx">{#if l.kind === 'add' || l.kind === 'del'}{l.text[0]}{#each spans(l) as sp, k (k)}{#if sp.changed}<span class="wd">{sp.text}</span>{:else}{sp.text}{/if}{/each}{:else}{l.text}{/if}</span>
  {/snippet}
  {#snippet hunkActs(l: DiffLine)}
    <span class="hunk-acts">
      {#if stageMode === 'unstaged' || stageMode === 'untracked'}
        {#if stageMode === 'unstaged'}<button class="btn small danger" onclick={() => apply(hunkLines(lines, l.hunk), 'discard', 'Hunk')}>Hunk verwerfen</button>{/if}
        <button class="btn small" onclick={() => apply(hunkLines(lines, l.hunk), 'stage', 'Hunk')}>Hunk stagen</button>
      {:else}
        <button class="btn small" onclick={() => apply(hunkLines(lines, l.hunk), 'unstage', 'Hunk')}>Hunk unstagen</button>
      {/if}
    </span>
  {/snippet}
  {#snippet cell(l: DiffLine | null, side: 'a' | 'b')}
    {#if !l}
      <div class="sx-cell empty-cell"></div>
    {:else}
      {@const pick = canStage && (l.kind === 'add' || l.kind === 'del')}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="sx-cell dl {l.kind === 'ctx' ? '' : l.kind}" class:pickable={pick} class:picked={pick && sel.has(l.idx)}
        onclick={(e) => pick && toggle(l.idx, e)} onmousedown={(e) => pick && down(l.idx, e)} onmouseenter={(e) => pick && enter(l.idx, e)}>
        <span class="ln">{side === 'a' ? (l.a ?? '') : (l.b ?? '')}</span>
        {@render text(l)}
      </div>
    {/if}
  {/snippet}

  {#if split}
    {#each rows as r, i (i)}
      {#if r.kind === 'full'}
        <div class="dl {r.line.kind}">
          {#if r.line.kind === 'h' && canStage}{@render hunkActs(r.line)}{/if}
          <span class="tx">{r.line.text}</span>
        </div>
      {:else}
        <div class="sx-row">
          {@render cell(r.left, 'a')}
          {@render cell(r.right, 'b')}
        </div>
      {/if}
    {/each}
  {:else}
    {#each shown as l (l.idx)}
      {#if l.kind === 'h' && canStage}
        <div class="dl h">
          {@render hunkActs(l)}
          <span class="tx">{l.text}</span>
        </div>
      {:else if canStage && (l.kind === 'add' || l.kind === 'del')}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div class="dl {l.kind} pickable" class:picked={sel.has(l.idx)} onclick={(e) => toggle(l.idx, e)}
          onmousedown={(e) => down(l.idx, e)} onmouseenter={(e) => enter(l.idx, e)} title="Klicken zum Auswählen, ziehen oder Shift-Klick für einen Bereich">
          <span class="ln">{l.a ?? ''}</span>
          <span class="ln">{l.b ?? ''}</span>
          {@render text(l)}
        </div>
      {:else}
        <div class="dl {l.kind === 'ctx' ? '' : l.kind}">
          <span class="ln">{l.a ?? ''}</span>
          <span class="ln">{l.b ?? ''}</span>
          {@render text(l)}
        </div>
      {/if}
    {/each}
  {/if}
  {#if lines.length > MAX_LINES}
    <div class="empty">… {lines.length - MAX_LINES} weitere Zeilen ausgeblendet</div>
  {/if}
</div>
