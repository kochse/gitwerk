<script lang="ts">
  import type { FileChange, StatusInfo } from '../../../shared/types'
  import type { FileKey } from './types'
  import FileRow from './FileRow.svelte'

  interface Props {
    status: StatusInfo
    selected: FileKey | null
    onSelect: (f: FileChange, staged: boolean) => void
    onStage: (paths: string[]) => void
    onUnstage: (paths: string[]) => void
    onDiscard: (f: FileChange) => void
    conflict: string | null
    onOpenConflict: (path: string) => void
    onResolve: (path: string, side: 'ours' | 'theirs') => void
  }
  let { status, selected, onSelect, onStage, onUnstage, onDiscard, conflict, onOpenConflict, onResolve }: Props = $props()

  const isSel = (f: FileChange, staged: boolean) =>
    selected?.kind === 'working' && selected.staged === staged && selected.path === f.path
  const total = $derived(status.staged.length + status.unstaged.length + status.conflicted.length)
</script>

<div class="files">
  {#if status.conflicted.length > 0}
    <div class="sec">Konflikte ({status.conflicted.length})</div>
    {#each status.conflicted as p (p)}
      <FileRow f={{ path: p, code: 'U' }} on={conflict === p} onclick={() => onOpenConflict(p)}>
        <button class="iconbtn" title="Unsere Version übernehmen (aktueller Branch)" onclick={(e) => { e.stopPropagation(); onResolve(p, 'ours') }}>unsere</button>
        <button class="iconbtn" title="Deren Version übernehmen (eingehender Branch)" onclick={(e) => { e.stopPropagation(); onResolve(p, 'theirs') }}>deren</button>
        <button class="iconbtn" title="Als gelöst markieren (Datei wie sie ist stagen)" onclick={(e) => { e.stopPropagation(); onStage([p]) }}>✓</button>
      </FileRow>
    {/each}
  {/if}

  <div class="sec">
    Staged ({status.staged.length})
    {#if status.staged.length > 0}
      <button onclick={() => onUnstage(status.staged.map((f) => f.path))}>− alle</button>
    {/if}
  </div>
  {#each status.staged as f ('s' + f.path)}
    <FileRow {f} on={isSel(f, true)} onclick={() => onSelect(f, true)}>
      <button class="iconbtn" title="Unstage" onclick={(e) => { e.stopPropagation(); onUnstage([f.path]) }}>−</button>
    </FileRow>
  {/each}

  <div class="sec">
    Unstaged ({status.unstaged.length})
    {#if status.unstaged.length > 0}
      <button onclick={() => onStage(status.unstaged.map((f) => f.path))}>＋ alle</button>
    {/if}
  </div>
  {#each status.unstaged as f ('u' + f.path)}
    <FileRow {f} on={isSel(f, false)} onclick={() => onSelect(f, false)}>
      <button class="iconbtn" title="Änderungen verwerfen" onclick={(e) => { e.stopPropagation(); onDiscard(f) }}>↺</button>
      <button class="iconbtn" title="Stage" onclick={(e) => { e.stopPropagation(); onStage([f.path]) }}>＋</button>
    </FileRow>
  {/each}

  {#if total === 0}
    <div class="empty" style="padding: 16px">Arbeitsverzeichnis ist sauber ✓</div>
  {/if}
</div>
