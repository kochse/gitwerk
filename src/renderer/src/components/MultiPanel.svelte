<script lang="ts">
  import type { Commit, FileChange } from '../../../shared/types'
  import type { FileKey } from './types'
  import FileRow from './FileRow.svelte'

  interface Props {
    /** selected commits, oldest first */
    commits: Commit[]
    files: FileChange[] | null
    error: string | null
    selected: FileKey | null
    target: string
    /** the selection is a run of commits at the tip of the current branch */
    canSquash: boolean
    disabled: boolean
    onFile: (f: FileChange) => void
    onFileMenu: (f: FileChange, e: MouseEvent) => void
    onPick: () => void
    onRevert: () => void
    onSquash: () => void
    onCopy: () => void
    onClear: () => void
  }
  let p: Props = $props()
</script>

<div class="meta-box">
  <h3>{p.commits.length} Commits ausgewählt</h3>
  <div class="multi-list">
    {#each p.commits as c (c.hash)}
      <div class="multi-c"><span class="mono dim">{c.hash.slice(0, 7)}</span> {c.subject}</div>
    {/each}
  </div>
  <div class="row multi-acts">
    <button class="btn small" disabled={p.disabled} onclick={p.onPick} title="Alle ausgewählten Commits nacheinander in „{p.target}“ übernehmen">Alle cherry-picken</button>
    <button class="btn small" disabled={p.disabled} onclick={p.onRevert}>Alle revertieren</button>
    <button class="btn small" disabled={p.disabled || !p.canSquash} onclick={p.onSquash}
      title={p.canSquash ? 'Zu einem Commit zusammenfassen' : 'Nur für aufeinanderfolgende Commits des aktuellen Branches'}>Zusammenfassen…</button>
    <button class="btn small" onclick={p.onCopy}>SHAs kopieren</button>
    <span class="spacer"></span>
    <button class="btn small" onclick={p.onClear}>Auswahl aufheben</button>
  </div>
</div>
<div class="files">
  <div class="sec">Gemeinsame Änderungen{#if p.files} ({p.files.length}){/if}</div>
  {#if p.error}
    <div class="empty">{p.error}</div>
  {:else if !p.files}
    <div class="empty"><span class="spin"></span></div>
  {:else}
    {#each p.files as f (f.path)}
      <FileRow {f} on={p.selected?.kind === 'range' && p.selected.path === f.path} onclick={() => p.onFile(f)} oncontext={(e) => p.onFileMenu(f, e)} />
    {/each}
  {/if}
</div>
