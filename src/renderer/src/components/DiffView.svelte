<script lang="ts">
  import { untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import type { PatchMode } from '../../../shared/types'
  import { buildPatch, hunkLines, parseDiff } from '../diff'

  interface Props {
    title: string
    subtitle?: string
    diff: string | null
    loading: boolean
    /** Enables hunk/line staging: 'unstaged' = working tree, 'staged' = index */
    stageMode?: 'unstaged' | 'staged' | null
    onPatch?: (patch: string, mode: PatchMode, what: string) => void
    onClose?: () => void
  }
  let { title, subtitle, diff, loading, stageMode = null, onPatch, onClose }: Props = $props()

  const MAX_LINES = 5000
  const SIZE_KEY = 'gitwerk.diffFontSize'
  const MIN_SIZE = 10
  const MAX_SIZE = 24

  function loadSize(): number {
    const n = Number(localStorage.getItem(SIZE_KEY))
    return n >= MIN_SIZE && n <= MAX_SIZE ? n : 13
  }

  let size = $state(loadSize())
  function changeSize(delta: number) {
    size = Math.min(MAX_SIZE, Math.max(MIN_SIZE, size + delta))
    localStorage.setItem(SIZE_KEY, String(size))
  }

  const lines = $derived(diff ? parseDiff(diff) : [])
  const shown = $derived(lines.slice(0, MAX_LINES))
  const canStage = $derived(!!stageMode && !!onPatch)

  // Selected +/- lines (raw indices); cleared whenever the diff changes.
  const sel = new SvelteSet<number>()
  let anchor: number | null = null
  $effect(() => {
    diff
    untrack(() => sel.clear())
    anchor = null
  })

  function toggle(idx: number, e: MouseEvent) {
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
      {#if stageMode === 'unstaged'}
        <button class="btn small danger" onclick={() => apply(sel, 'discard', plural(sel.size))}>Zeilen verwerfen</button>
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
  {#each shown as l (l.idx)}
    {#if l.kind === 'h' && canStage}
      <div class="dl h">
        <span class="hunk-acts">
          {#if stageMode === 'unstaged'}
            <button class="btn small danger" onclick={() => apply(hunkLines(lines, l.hunk), 'discard', 'Hunk')}>Hunk verwerfen</button>
            <button class="btn small" onclick={() => apply(hunkLines(lines, l.hunk), 'stage', 'Hunk')}>Hunk stagen</button>
          {:else}
            <button class="btn small" onclick={() => apply(hunkLines(lines, l.hunk), 'unstage', 'Hunk')}>Hunk unstagen</button>
          {/if}
        </span>
        <span class="tx">{l.text}</span>
      </div>
    {:else if canStage && (l.kind === 'add' || l.kind === 'del')}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="dl {l.kind} pickable" class:picked={sel.has(l.idx)} onclick={(e) => toggle(l.idx, e)} title="Klicken zum Auswählen, Shift-Klick für einen Bereich">
        <span class="ln">{l.a ?? ''}</span>
        <span class="ln">{l.b ?? ''}</span>
        <span class="tx">{l.text}</span>
      </div>
    {:else}
      <div class="dl {l.kind === 'ctx' ? '' : l.kind}">
        <span class="ln">{l.a ?? ''}</span>
        <span class="ln">{l.b ?? ''}</span>
        <span class="tx">{l.text}</span>
      </div>
    {/if}
  {/each}
  {#if lines.length > MAX_LINES}
    <div class="empty">… {lines.length - MAX_LINES} weitere Zeilen ausgeblendet</div>
  {/if}
</div>
