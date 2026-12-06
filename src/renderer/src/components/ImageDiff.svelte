<script lang="ts">
  import { tr } from '../i18n.svelte'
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

  const MIME: Record<string, string> = {
    svg: 'image/svg+xml',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    ico: 'image/x-icon',
    avif: 'image/avif',
    bmp: 'image/bmp',
    gif: 'image/gif',
    webp: 'image/webp',
    png: 'image/png'
  }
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
        <button class:on={mode === 'side'} onclick={() => setMode('side')}>{tr('Nebeneinander')}</button>
        <button class:on={mode === 'fade'} onclick={() => setMode('fade')}>{tr('Überblenden')}</button>
        <button class:on={mode === 'diff'} onclick={() => setMode('diff')}>{tr('Differenz')}</button>
      </span>
    {/if}
    {#if onFileView}
      <button class="btn small" onclick={() => onFileView('history')}>{tr('Historie')}</button>
    {/if}
    {#if onClose}<button class="btn small" onclick={onClose} title={tr('Zurück zum Verlauf (Esc)')}>{tr('✕ Schließen')}</button>{/if}
  </div>
  {#if error}
    <div class="empty">{error}</div>
  {:else if pair}
    {#if !before && !after}
      <div class="empty">{tr('Kein Bild vorhanden')}</div>
    {:else if !both || mode === 'side'}
      <div class="img-side">
        {#each [['before', before, pair.before, tr('Vorher')], ['after', after, pair.after, tr('Nachher')]] as const as [side, src, blob, label] (side)}
          <figure class="img-cell {side}">
            <figcaption>
              <b>{label}</b>
              {#if blob}<span class="dim">{dims[side] ?? ''} · {kb(blob.size)}</span>{:else}<span class="dim"
                  >{side === 'before' ? tr('neu') : tr('gelöscht')}</span
                >{/if}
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
          <img src={before} alt={tr('Vorher')} onload={(e) => size(e, 'before')} />
          <img
            class="top"
            src={after}
            alt={tr('Nachher')}
            style:opacity={mode === 'fade' ? fade / 100 : 1}
            onload={(e) => size(e, 'after')}
          />
        </div>
        <div class="img-controls">
          {#if mode === 'fade'}
            <span class="dim">{tr('Vorher')}</span>
            <input type="range" min="0" max="100" bind:value={fade} aria-label={tr('Überblenden')} />
            <span class="dim">{tr('Nachher')}</span>
          {:else}
            <span class="dim">{tr('Gleiche Pixel erscheinen schwarz, Unterschiede hell.')}</span>
          {/if}
        </div>
        <div class="dim img-meta">
          {tr('Vorher {p0} · {p1} → Nachher {p2} · {p3} ({p4}{p5})', {
            p0: dims.before ?? '',
            p1: kb(pair.before!.size),
            p2: dims.after ?? '',
            p3: kb(pair.after!.size),
            p4: delta >= 0 ? '+' : '−',
            p5: kb(Math.abs(delta))
          })}
        </div>
      </div>
    {/if}
  {/if}
</div>
