<script lang="ts">
  import type { FileChange, StashDetails } from '../../../shared/types'
  import DiffView from './DiffView.svelte'
  import FileRow from './FileRow.svelte'

  interface Props {
    index: number
    loadDetails: (index: number) => Promise<StashDetails>
    loadDiff: (index: number, path: string) => Promise<string>
    onApply: (index: number, pop: boolean) => void
    onBranch: (index: number) => void
    onDrop: (index: number) => void
    onClose: () => void
  }
  let { index, loadDetails, loadDiff, onApply, onBranch, onDrop, onClose }: Props = $props()

  let details = $state.raw<StashDetails | null>(null)
  let error = $state<string | null>(null)
  let selFile = $state<FileChange | null>(null)
  let diffText = $state<string | null>(null)
  let diffLoading = $state(false)

  $effect(() => {
    const i = index
    let live = true
    details = null
    error = null
    selFile = null
    diffText = null
    loadDetails(i)
      .then((d) => {
        if (!live) return
        details = d
        if (d.files[0]) selFile = d.files[0]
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
    loadDiff(index, f.path)
      .then((d) => live && (diffText = d))
      .catch((e) => live && (diffText = `\\ ${(e as Error).message}`))
      .finally(() => live && (diffLoading = false))
    return () => (live = false)
  })
</script>

<div class="diff compare-view">
  <div class="dh">
    <span class="dh-title"
      >Stash {index}{#if details}: {details.message.replace(/^(WIP )?[Oo]n [^:]+: /, '')}{/if}</span
    >
    <span class="spacer"></span>
    <button
      class="btn small"
      onclick={() => {
        onApply(index, false)
        onClose()
      }}>Anwenden</button
    >
    <button
      class="btn small primary"
      onclick={() => {
        onApply(index, true)
        onClose()
      }}>Pop</button
    >
    <button
      class="btn small"
      onclick={() => {
        onBranch(index)
        onClose()
      }}>⑂ Branch…</button
    >
    <button
      class="btn small danger"
      onclick={() => {
        onDrop(index)
        onClose()
      }}>Verwerfen…</button
    >
    <button class="btn small" onclick={onClose} title="Schließen (Esc)">✕</button>
  </div>

  {#if error}
    <div class="empty">{error}</div>
  {:else if !details}
    <div class="empty"><span class="spin"></span> Lade Stash…</div>
  {:else if details.files.length === 0}
    <div class="empty">Dieser Stash enthält keine Dateiänderungen</div>
  {:else}
    <div class="split-overlay">
      <div class="split-files">
        <div class="sec">Dateien ({details.files.length})</div>
        {#each details.files as f (f.path)}
          <FileRow {f} on={selFile?.path === f.path} onclick={() => (selFile = f)} />
        {/each}
      </div>
      <div class="split-diff">
        {#if selFile}
          <DiffView title={selFile.path} subtitle={`stash@{${index}}`} diff={diffText} loading={diffLoading} {onClose} />
        {:else}
          <div class="empty">Datei auswählen</div>
        {/if}
      </div>
    </div>
  {/if}
</div>
