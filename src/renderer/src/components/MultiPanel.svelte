<script lang="ts">
  import { tr } from '../i18n.svelte'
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
  <h3>{tr('{n} Commits ausgewählt', { n: p.commits.length })}</h3>
  <div class="multi-list">
    {#each p.commits as c (c.hash)}
      <div class="multi-c"><span class="mono dim">{c.hash.slice(0, 7)}</span> {c.subject}</div>
    {/each}
  </div>
  <div class="row multi-acts">
    <button
      class="btn small"
      disabled={p.disabled}
      onclick={p.onPick}
      title={tr('Alle ausgewählten Commits nacheinander in „{target}“ übernehmen', { target: p.target })}>{tr('Alle cherry-picken')}</button
    >
    <button class="btn small" disabled={p.disabled} onclick={p.onRevert}>{tr('Alle revertieren')}</button>
    <button
      class="btn small"
      disabled={p.disabled || !p.canSquash}
      onclick={p.onSquash}
      title={p.canSquash ? tr('Zu einem Commit zusammenfassen') : tr('Nur für aufeinanderfolgende Commits des aktuellen Branches')}
      >{tr('Zusammenfassen…')}</button
    >
    <button class="btn small" onclick={p.onCopy}>{tr('SHAs kopieren')}</button>
    <span class="spacer"></span>
    <button class="btn small" onclick={p.onClear}>{tr('Auswahl aufheben')}</button>
  </div>
</div>
<div class="files">
  <div class="sec">
    {tr('Gemeinsame Änderungen')}{#if p.files}
      ({p.files.length}){/if}
  </div>
  {#if p.error}
    <div class="empty">{p.error}</div>
  {:else if !p.files}
    <div class="empty"><span class="spin"></span></div>
  {:else}
    {#each p.files as f (f.path)}
      <FileRow
        {f}
        on={p.selected?.kind === 'range' && p.selected.path === f.path}
        onclick={() => p.onFile(f)}
        oncontext={(e) => p.onFileMenu(f, e)}
      />
    {/each}
  {/if}
</div>
