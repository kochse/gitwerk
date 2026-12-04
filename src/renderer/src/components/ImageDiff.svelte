<script lang="ts">
  import type { ImageBlob, ImagePair } from '../../../shared/types'

  interface Props {
    title: string
    subtitle?: string
    load: () => Promise<ImagePair>
    onClose?: () => void
    onFileView?: (mode: 'history' | 'blame') => void
  }
  let { title, subtitle, load, onClose, onFileView }: Props = $props()

  type Mode = 'side' | 'fade' | 'diff'
  let mode = $state<Mode>((localStorage.getItem('gitwerk.imageMode') as Mode) || 'side')
  let pair = $state.raw<ImagePair | null>(null)
  let error = $state<string | null>(null)
  let fade = $state(50)
  let dims = $state<{ before?: string; after?: string }>({})

  $effect(() => {
    let live = true
    pair = null
    error = null
    dims = {}
    load()
      .then((p) => live && (pair = p))
      .catch((e) => live && (error = (e as Error).message))
    return () => (live = false)
  })

  function setMode(m: Mode) {
    mode = m
    localStorage.setItem('gitwerk.imageMode', m)
  }

  const MIME: Record<string, string> = { svg: 'image/svg+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', ico: 'image/x-icon', avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', webp: 'image/webp', png: 'image/png' }
  const mime = $derived(MIME[title.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/png')
  const url = (b: ImageBlob | null) => (b ? `data:${mime};base64,${b.base64}` : null)
  const before = $derived(url(pair?.before ?? null))
  const after = $derived(url(pair?.after ?? null))
  const both = $derived(!!before && !!after)

  function kb(n: number) {
    return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`
  }
  function size(e: Event, side: 'before' | 'after') {
    const img = e.currentTarget as HTMLImageElement
    dims = { ...dims, [side]: `${img.naturalWidth} × ${img.naturalHeight}` }
  }
  const delta = $derived(pair?.before && pair?.after ? pair.after.size - pair.before.size : 0)
</script>

<div class="diff imgdiff">
  <div class="dh">
    <span class="dh-title">{title}</span>
    {#if subtitle}<span class="dh-sub">{subtitle}</span>{/if}
    {#if !pair && !error}<span class="spin"></span>{/if}
    <span class="spacer"></span>
    {#if both}
      <span class="seg">
        <button class:on={mode === 'side'} onclick={() => setMode('side')}>Nebeneinander</button>
        <button class:on={mode === 'fade'} onclick={() => setMode('fade')}>Überblenden</button>
        <button class:on={mode === 'diff'} onclick={() => setMode('diff')}>Differenz</button>
      </span>
    {/if}
    {#if onFileView}
      <button class="btn small" onclick={() => onFileView('history')}>Historie</button>
    {/if}
    {#if onClose}<button class="btn small" onclick={onClose} title="Zurück zum Verlauf (Esc)">✕ Schließen</button>{/if}
  </div>
  {#if error}
    <div class="empty">{error}</div>
  {:else if pair}
    {#if !before && !after}
      <div class="empty">Kein Bild vorhanden</div>
    {:else if !both || mode === 'side'}
      <div class="img-side">
        {#each [['before', before, pair.before, 'Vorher'], ['after', after, pair.after, 'Nachher']] as const as [side, src, blob, label] (side)}
          <figure class="img-cell {side}">
            <figcaption>
              <b>{label}</b>
              {#if blob}<span class="dim">{dims[side] ?? ''} · {kb(blob.size)}</span>{:else}<span class="dim">{side === 'before' ? 'neu' : 'gelöscht'}</span>{/if}
            </figcaption>
            <div class="img-frame">
              {#if src}<img {src} alt={label} onload={(e) => size(e, side)} />{:else}<div class="img-none">—</div>{/if}
            </div>
          </figure>
        {/each}
      </div>
    {:else}
      <div class="img-stack-wrap">
        <div class="img-stack img-frame" class:difference={mode === 'diff'}>
          <img src={before} alt="Vorher" onload={(e) => size(e, 'before')} />
          <img class="top" src={after} alt="Nachher" style:opacity={mode === 'fade' ? fade / 100 : 1} onload={(e) => size(e, 'after')} />
        </div>
        <div class="img-controls">
          {#if mode === 'fade'}
            <span class="dim">Vorher</span>
            <input type="range" min="0" max="100" bind:value={fade} aria-label="Überblenden" />
            <span class="dim">Nachher</span>
          {:else}
            <span class="dim">Gleiche Pixel erscheinen schwarz, Unterschiede hell.</span>
          {/if}
        </div>
        <div class="dim img-meta">
          Vorher {dims.before ?? ''} · {kb(pair.before!.size)} → Nachher {dims.after ?? ''} · {kb(pair.after!.size)}
          ({delta >= 0 ? '+' : '−'}{kb(Math.abs(delta))})
        </div>
      </div>
    {/if}
  {/if}
</div>
