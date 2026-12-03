<script lang="ts">
  import { parseDiff } from '../diff'

  interface Props {
    title: string
    subtitle?: string
    diff: string | null
    loading: boolean
    onClose?: () => void
  }
  let { title, subtitle, diff, loading, onClose }: Props = $props()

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
  {#if diff !== null && lines.length === 0}
    <div class="empty">Keine Textänderungen</div>
  {/if}
  {#each shown as l, i (i)}
    <div class="dl {l.kind === 'ctx' ? '' : l.kind}">
      <span class="ln">{l.a ?? ''}</span>
      <span class="ln">{l.b ?? ''}</span>
      <span class="tx">{l.text}</span>
    </div>
  {/each}
  {#if lines.length > MAX_LINES}
    <div class="empty">… {lines.length - MAX_LINES} weitere Zeilen ausgeblendet</div>
  {/if}
</div>
