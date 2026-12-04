<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { FileChange, StatusInfo } from '../../../shared/types'
  import type { FileKey } from './types'
  import FileRow from './FileRow.svelte'
  import { langFor, tokenize } from '../highlight'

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
    /** diff of a file, for the preview while hovering it */
    loadPreview?: (f: FileChange, staged: boolean) => Promise<string>
  }
  let { status, selected, onSelect, onStage, onUnstage, onDiscard, conflict, onOpenConflict, onResolve, onFileMenu, onSplit, splitting, onPush, loadPreview }: Props = $props()

  // Preview: the first changes of the file under the mouse, after a short pause
  type PeekLine = { kind: 'add' | 'del' | 'ctx'; text: string }
  let peek = $state.raw<{ path: string; line: number; lines: PeekLine[]; lang: string | null } | null>(null)
  let peekTimer: ReturnType<typeof setTimeout> | undefined
  let peekSeq = 0
  function hover(f: FileChange, staged: boolean, inside: boolean) {
    clearTimeout(peekTimer)
    const seq = ++peekSeq
    if (!inside || !loadPreview) {
      peekTimer = setTimeout(() => seq === peekSeq && (peek = null), 250)
      return
    }
    peekTimer = setTimeout(async () => {
      const text = await loadPreview(f, staged).catch(() => '')
      if (seq !== peekSeq) return
      peek = firstChanges(f.path, text)
    }, 350)
  }
  /** first hunk, trimmed to the lines around the first changes */
  function firstChanges(path: string, diff: string) {
    const lines = diff.split('\n')
    const at = lines.findIndex((l) => l.startsWith('@@'))
    if (at === -1) return null
    const start = Number(/\+(\d+)/.exec(lines[at])?.[1] ?? 1)
    const out: PeekLine[] = []
    let firstChange = -1
    for (const l of lines.slice(at + 1)) {
      if (l.startsWith('@@') || l.startsWith('diff ')) break
      if (l.startsWith('\\')) continue
      const kind = l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : 'ctx'
      if (kind !== 'ctx' && firstChange === -1) firstChange = out.length
      out.push({ kind, text: l.slice(1) })
    }
    if (firstChange === -1) return null
    const from = Math.max(0, firstChange - 2)
    const ctxBefore = out.slice(0, from).filter((l) => l.kind !== 'del').length
    return { path, line: start + ctxBefore, lines: out.slice(from, from + 9), lang: langFor(path) }
  }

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
    {tr('Gestaged · {n}', { n: status.staged.length })}
    {#if status.staged.length > 0}
      <button onclick={() => onUnstage(status.staged.map((f) => f.path))}>{tr('Alle entfernen')}</button>
    {/if}
  </div>
  {#if status.staged.length === 0 && status.unstaged.length > 0}
    <div class="stage-hint">
      {tr('Noch nichts gestaged. Datei anklicken zum Ansehen, Häkchen setzen zum Stagen – oder einzelne Zeilen im Diff.')}
    </div>
  {/if}
  {#each status.staged as f ('s' + f.path)}
    <FileRow {f} on={isSel(f, true)} onclick={() => onSelect(f, true)} oncontext={(e) => onFileMenu(f, true, e)}
      check={{ on: true, label: tr('Unstage'), toggle: () => onUnstage([f.path]) }} onhover={(i) => hover(f, true, i)} />
  {/each}

  <div class="sec">
    {tr('Nicht gestaged · {n}', { n: status.unstaged.length })}
    {#if status.unstaged.length > 0}
      <button onclick={() => onStage(status.unstaged.map((f) => f.path))}>{tr('Alle stagen')}</button>
    {/if}
  </div>
  {#each status.unstaged as f ('u' + f.path)}
    <FileRow {f} on={isSel(f, false)} onclick={() => onSelect(f, false)} oncontext={(e) => onFileMenu(f, false, e)}
      check={{ on: false, label: tr('Stage'), toggle: () => onStage([f.path]) }} onhover={(i) => hover(f, false, i)}>
      <button class="iconbtn" title={tr('Änderungen verwerfen')} onclick={(e) => { e.stopPropagation(); onDiscard(f) }}>↺</button>
    </FileRow>
  {/each}

  {#if peek}
    <div class="peek">
      <div class="peek-head"><span>{peek.path.split('/').pop()}</span><span class="dim">{tr('ab Zeile {n}', { n: peek.line })}</span></div>
      {#each peek.lines as l, i (i)}
        <div class="peek-line {l.kind}"><span class="peek-sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>{#each tokenize(l.text, peek.lang) as t, j (j)}<span class={t.kind ? `sy-${t.kind}` : undefined}>{t.text}</span>{/each}</div>
      {/each}
    </div>
  {/if}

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
