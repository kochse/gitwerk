<script lang="ts">
  import { tr } from '../i18n.svelte'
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
    onFileMenu: (f: FileChange, staged: boolean, e: MouseEvent) => void
    /** asks Claude to split all changes into commits */
    onSplit: () => void
    splitting: boolean
    /** offered in the empty state when there are unpushed commits */
    onPush?: () => void
  }
  let { status, selected, onSelect, onStage, onUnstage, onDiscard, conflict, onOpenConflict, onResolve, onFileMenu, onSplit, splitting, onPush }: Props = $props()

  const isSel = (f: FileChange, staged: boolean) =>
    selected?.kind === 'working' && selected.staged === staged && selected.path === f.path
  const total = $derived(status.staged.length + status.unstaged.length + status.conflicted.length)
</script>

<div class="files">
  {#if status.staged.length + status.unstaged.length > 1 && !status.operation}
    <button class="split-btn" disabled={splitting} onclick={onSplit} title={tr('Claude schlägt vor, wie sich alle Änderungen auf mehrere sinnvolle Commits verteilen')}>
      {#if splitting}<span class="spin"></span> {tr('Claude gruppiert die Änderungen…')}{:else}{tr('✨ In Commits aufteilen…')}{/if}
    </button>
  {/if}
  {#if status.conflicted.length > 0}
    <div class="sec">{tr('Konflikte ({n})', { n: status.conflicted.length })}</div>
    {#each status.conflicted as p (p)}
      <FileRow f={{ path: p, code: 'U' }} on={conflict === p} onclick={() => onOpenConflict(p)}>
        <button class="iconbtn" title={tr('Unsere Version übernehmen (aktueller Branch)')} onclick={(e) => { e.stopPropagation(); onResolve(p, 'ours') }}>{tr('unsere')}</button>
        <button class="iconbtn" title={tr('Deren Version übernehmen (eingehender Branch)')} onclick={(e) => { e.stopPropagation(); onResolve(p, 'theirs') }}>{tr('deren')}</button>
        <button class="iconbtn" title={tr('Als gelöst markieren (Datei wie sie ist stagen)')} onclick={(e) => { e.stopPropagation(); onStage([p]) }}>✓</button>
      </FileRow>
    {/each}
  {/if}

  <div class="sec">
    {tr('Staged ({n})', { n: status.staged.length })}
    {#if status.staged.length > 0}
      <button onclick={() => onUnstage(status.staged.map((f) => f.path))}>{tr('− alle')}</button>
    {/if}
  </div>
  {#if status.staged.length === 0 && status.unstaged.length > 0}
    <div class="stage-hint">
      {tr('Noch nichts gestaged. Datei anklicken zum Ansehen, ＋ zum Stagen – oder einzelne Zeilen im Diff.')}
    </div>
  {/if}
  {#each status.staged as f ('s' + f.path)}
    <FileRow {f} on={isSel(f, true)} onclick={() => onSelect(f, true)} oncontext={(e) => onFileMenu(f, true, e)}>
      <button class="iconbtn" title={tr('Unstage')} onclick={(e) => { e.stopPropagation(); onUnstage([f.path]) }}>−</button>
    </FileRow>
  {/each}

  <div class="sec">
    {tr('Unstaged ({n})', { n: status.unstaged.length })}
    {#if status.unstaged.length > 0}
      <button onclick={() => onStage(status.unstaged.map((f) => f.path))}>{tr('＋ alle')}</button>
    {/if}
  </div>
  {#each status.unstaged as f ('u' + f.path)}
    <FileRow {f} on={isSel(f, false)} onclick={() => onSelect(f, false)} oncontext={(e) => onFileMenu(f, false, e)}>
      <button class="iconbtn" title={tr('Änderungen verwerfen')} onclick={(e) => { e.stopPropagation(); onDiscard(f) }}>↺</button>
      <button class="iconbtn" title={tr('Stage')} onclick={(e) => { e.stopPropagation(); onStage([f.path]) }}>＋</button>
    </FileRow>
  {/each}

  {#if total === 0}
    <div class="clean-state">
      <div class="clean-ico">✓</div>
      <div class="clean-title">{tr('Arbeitsverzeichnis ist sauber ✓')}</div>
      {#if status.ahead > 0 && onPush}
        <p class="dim">{status.ahead === 1 ? tr('1 Commit ist noch nicht gepusht.') : tr('{n} Commits sind noch nicht gepusht.', { n: status.ahead })}</p>
        <button class="btn primary small" onclick={onPush}>{tr('⇡ Push')}</button>
      {:else if status.behind > 0}
        <p class="dim">{tr('Auf dem Remote gibt es {n} neue Commits.', { n: status.behind })}</p>
      {:else}
        <p class="dim">{tr('Änderungen an Dateien erscheinen hier automatisch.')}</p>
      {/if}
    </div>
  {/if}
</div>
