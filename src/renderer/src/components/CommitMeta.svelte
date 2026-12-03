<script lang="ts">
  import type { CommitDetails, FileChange } from '../../../shared/types'
  import type { FileKey } from './types'
  import FileRow from './FileRow.svelte'

  let { d, selected, onSelect }: { d: CommitDetails; selected: FileKey | null; onSelect: (f: FileChange) => void } = $props()
</script>

<div class="meta-box">
  <h3>{d.subject}</h3>
  {#if d.body}<pre>{d.body}</pre>{/if}
  <div class="kv">
    <span>Autor</span><span>{d.author} &lt;{d.email}&gt;</span>
    <span>Datum</span><span>{new Date(d.date).toLocaleString('de-DE')}</span>
    <span>Commit</span><span class="mono">{d.hash}</span>
    {#if d.parents.length > 0}
      <span>Eltern</span><span class="mono">{d.parents.map((p) => p.slice(0, 7)).join(', ')}</span>
    {/if}
  </div>
</div>
<div class="files">
  <div class="sec">Dateien ({d.files.length})</div>
  {#each d.files as f (f.path)}
    <FileRow {f} on={selected?.kind === 'commit' && selected.path === f.path} onclick={() => onSelect(f)} />
  {/each}
</div>
