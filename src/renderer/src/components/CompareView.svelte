<script lang="ts">
  import type { CompareResult, FileChange } from '../../../shared/types'
  import DiffView from './DiffView.svelte'
  import FileRow from './FileRow.svelte'

  interface Props {
    from: string
    to: string
    threeDot: boolean
    loadCompare: (from: string, to: string, threeDot: boolean) => Promise<CompareResult>
    loadDiff: (from: string, to: string, threeDot: boolean, path: string) => Promise<string>
    onSwap: () => void
    onToggleMode: () => void
    onClose: () => void
  }
  let { from, to, threeDot, loadCompare, loadDiff, onSwap, onToggleMode, onClose }: Props = $props()

  let result = $state.raw<CompareResult | null>(null)
  let error = $state<string | null>(null)
  let selFile = $state<FileChange | null>(null)
  let diffText = $state<string | null>(null)
  let diffLoading = $state(false)

  $effect(() => {
    const a = from
    const b = to
    const mode = threeDot
    let live = true
    result = null
    error = null
    selFile = null
    diffText = null
    loadCompare(a, b, mode)
      .then((r) => {
        if (!live) return
        result = r
        if (r.files[0]) selFile = r.files[0]
      })
      .catch((e) => live && (error = (e as Error).message))
    return () => (live = false)
  })

  $effect(() => {
    const f = selFile
    if (!f) {
      diffText = null
      return
    }
    let live = true
    diffLoading = true
    loadDiff(from, to, threeDot, f.path)
      .then((d) => live && (diffText = d))
      .catch((e) => live && (diffText = `\\ ${(e as Error).message}`))
      .finally(() => live && (diffLoading = false))
    return () => (live = false)
  })

  const short = (r: string) => (/^[0-9a-f]{40}$/i.test(r) ? r.slice(0, 7) : r)
</script>

<div class="diff compare-view">
  <div class="dh">
    <span class="dh-title mono">{short(from)} {threeDot ? '…' : '→'} {short(to)}</span>
    {#if result}
      <span class="dim"
        >{result.files.length}
        {result.files.length === 1 ? 'Datei' : 'Dateien'} · {result.commits.length}
        {result.commits.length === 1 ? 'Commit' : 'Commits'}</span
      >
    {/if}
    <span class="seg">
      <button class:on={!threeDot} onclick={() => threeDot && onToggleMode()} title="Direkter Vergleich (A..B)">Direkt</button>
      <button class:on={threeDot} onclick={() => !threeDot && onToggleMode()} title="Seit gemeinsamer Basis (A...B)">Merge-Base</button>
    </span>
    <button class="btn small" onclick={onSwap} title="Richtung umkehren">⇄ Tauschen</button>
    <span class="spacer"></span>
    <button class="btn small" onclick={onClose} title="Zurück zum Verlauf (Esc)">✕ Schließen</button>
  </div>

  {#if error}
    <div class="empty">{error}</div>
  {:else if !result}
    <div class="empty"><span class="spin"></span> Vergleiche…</div>
  {:else if result.files.length === 0}
    <div class="empty">Keine Unterschiede zwischen {short(from)} und {short(to)}</div>
  {:else}
    <div class="split-overlay">
      <div class="split-files">
        <div class="sec">Geänderte Dateien ({result.files.length})</div>
        {#each result.files as f (f.path)}
          <FileRow {f} on={selFile?.path === f.path} onclick={() => (selFile = f)} />
        {/each}
      </div>
      <div class="split-diff">
        {#if selFile}
          <DiffView
            title={selFile.path}
            subtitle={`${short(from)} ${threeDot ? '…' : '→'} ${short(to)}`}
            diff={diffText}
            loading={diffLoading}
            {onClose}
          />
        {:else}
          <div class="empty">Datei auswählen</div>
        {/if}
      </div>
    </div>
  {/if}
</div>
