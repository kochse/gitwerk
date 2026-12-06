<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { MergeCheckResult, MergeOverview, Operation } from '../../../shared/types'

  interface Props {
    operation: NonNullable<Operation>
    overview: MergeOverview | null
    /** conflicted files from the status (the overview may lag behind a moment) */
    conflicted: string[]
    /** the file open in the conflict editor */
    current: string | null
    busy: boolean
    onOpen: (path: string) => void
    onApplyTrivial: () => void
    /** status line while Claude Code resolves the conflicts, else null */
    resolving?: string | null
    onResolveAll?: () => void
    onShowRun?: () => void
    onAbort: () => void
    onContinue: () => void
    /** the project check once all conflicts are solved: running, or its last result */
    check?: { running: true } | MergeCheckResult | null
    onCheck?: () => void
    onShowCheck?: (r: MergeCheckResult) => void
    /** turns git rerere on (offered while it is off) */
    onEnableRerere?: () => void
  }
  let {
    operation,
    overview,
    conflicted,
    current,
    busy,
    onOpen,
    onApplyTrivial,
    resolving,
    onResolveAll,
    onShowRun,
    onAbort,
    onContinue,
    check,
    onCheck,
    onShowCheck,
    onEnableRerere
  }: Props = $props()

  const OP_LABEL = $derived({ merge: tr('Merge'), rebase: tr('Rebase'), 'cherry-pick': tr('Cherry-Pick'), revert: tr('Revert') } as const)

  const files = $derived(
    conflicted.map(
      (path) => overview?.files.find((f) => f.path === path) ?? { path, blocks: 0, trivial: 0, lockfile: false, reused: false }
    )
  )
  const open = $derived(files.reduce((n, f) => n + f.blocks, 0))
  const trivial = $derived(files.reduce((n, f) => n + f.trivial, 0))

  // progress over the whole operation: the most open blocks seen so far is the starting point
  let most = $state(0)
  $effect(() => {
    if (open > most) most = open
  })
  const solved = $derived(Math.max(0, most - open))
  const pct = $derived(most ? Math.round((solved / most) * 100) : conflicted.length ? 0 : 100)

  const reused = $derived(files.filter((f) => f.reused).length)
  const result = $derived(check && !('running' in check) ? check : null)

  const step = $derived(overview?.step ?? null)
  const name = (p: string) => p.split('/').pop() ?? p
</script>

<div class="opbar cockpit" data-testid="merge-cockpit">
  <div class="ck-row">
    <span class="op-ico">⚠</span>
    <b>{tr('{p0} läuft', { p0: OP_LABEL[operation] })}</b>
    {#if step}
      <span class="ck-step" title={step.subject}
        >{tr('Commit {current} von {total}: {subject}', { current: step.current, total: step.total, subject: step.subject })}</span
      >
    {/if}
    <div class="spacer"></div>
    {#if conflicted.length > 0}
      <span class="ck-count">
        {tr('{files} · {blocks}', {
          files: conflicted.length === 1 ? tr('1 Datei') : tr('{n} Dateien', { n: conflicted.length }),
          blocks: open === 0 ? tr('zu prüfen') : open === 1 ? tr('1 Block offen') : tr('{n} Blöcke offen', { n: open })
        })}
      </span>
      {#if trivial > 0}
        <button
          class="btn small good"
          disabled={busy}
          onclick={onApplyTrivial}
          title={tr('Gleiche Änderung auf beiden Seiten, nur Leerraum oder nur Imports – ohne Entscheidung lösbar')}
        >
          {trivial === 1 ? tr('1 Block trivial – übernehmen') : tr('{n} Blöcke trivial – alle übernehmen', { n: trivial })}
        </button>
      {/if}
      {#if resolving}
        <button class="btn small ai ck-run" onclick={onShowRun} title={resolving}><span class="spin"></span> {resolving}</button>
      {:else if onResolveAll && open > 0}
        <button
          class="btn small ai"
          disabled={busy}
          onclick={onResolveAll}
          title={tr('Claude Code löst alle Konflikte; du prüfst danach jede Datei')}>{tr('✨ Alle mit Claude Code lösen')}</button
        >
      {/if}
    {:else}
      <span>{tr('Alle Konflikte gelöst')}</span>
      {#if overview?.check && onCheck}
        {#if check && 'running' in check}
          <span class="ck-check"><span class="spin"></span> {tr('Prüfe: {command}', { command: overview.check })}</span>
        {:else if result}
          <button
            class="btn small"
            class:good={result.ok}
            class:danger={!result.ok}
            onclick={() => onShowCheck?.(result)}
            title={tr('Ausgabe ansehen')}
          >
            {result.ok ? tr('✓ Prüfung bestanden') : tr('✗ Prüfung fehlgeschlagen')}
          </button>
          <button class="btn small" disabled={busy} onclick={onCheck} title={overview.check}>{tr('Erneut prüfen')}</button>
        {:else}
          <button
            class="btn small"
            disabled={busy}
            onclick={onCheck}
            title={tr('Vor dem Fortsetzen prüfen, ob das Projekt mit den gelösten Konflikten noch baut: {command}', {
              command: overview.check
            })}
          >
            {tr('▶ Prüfen: {command}', { command: overview.check })}
          </button>
        {/if}
      {/if}
    {/if}
    <button class="btn" disabled={busy} onclick={onAbort}>{tr('Abbrechen')}</button>
    <button class="btn primary" disabled={busy || conflicted.length > 0} onclick={onContinue}>{tr('Fortsetzen')}</button>
  </div>

  {#if step && step.total > 1}
    <div class="ck-timeline" aria-label={tr('Fortschritt des Rebase')}>
      {#each Array.from({ length: step.total }, (_, i) => i + 1) as n (n)}
        <span class="ck-dot" class:done={n < step.current} class:now={n === step.current}></span>
      {/each}
    </div>
  {/if}

  {#if conflicted.length > 0}
    <div class="ck-row ck-files">
      <div class="ck-bar" title={tr('{solved} von {total} Blöcken gelöst', { solved, total: most })}>
        <span style:width="{pct}%"></span>
      </div>
      {#each files as f (f.path)}
        <button class="ck-file" class:on={f.path === current} onclick={() => onOpen(f.path)} title={f.path}>
          {name(f.path)}
          {#if f.lockfile}<span class="ck-tag">{tr('Lockfile')}</span>{/if}
          {#if f.reused}<span class="ck-reused" title={tr('Wie beim letzten Mal gelöst (git rerere) – prüfen')}>↻</span>{/if}
          {#if f.blocks}<span class="ck-n">{f.blocks}</span>{:else}<span
              class="ck-review"
              title={tr('Keine Konfliktmarker mehr – prüfen und als gelöst markieren')}>{tr('prüfen')}</span
            >{/if}
          {#if f.trivial}<span class="ck-triv" title={tr('davon trivial')}>≡{f.trivial}</span>{/if}
        </button>
      {/each}
      {#if reused}
        <span class="ck-note" title={tr('git rerere hat Lösungen von früher wiederverwendet. Jede Datei prüfen und übernehmen.')}
          >{reused === 1 ? tr('↻ 1 Datei wie zuvor gelöst') : tr('↻ {n} Dateien wie zuvor gelöst', { n: reused })}</span
        >
      {/if}
      {#if overview && !overview.rerere && onEnableRerere}
        <button
          class="btn small ck-rerere"
          disabled={busy}
          onclick={onEnableRerere}
          title={tr(
            'git rerere merkt sich, wie du einen Konflikt gelöst hast, und wendet die Lösung beim nächsten gleichen Konflikt selbst an – etwa bei wiederholten Rebases.'
          )}>{tr('↻ Lösungen merken')}</button
        >
      {/if}
      {#if !current}
        <button class="btn small primary" onclick={() => onOpen(files[0].path)}>{tr('Konflikte lösen ⇥')}</button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .cockpit {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }
  .ck-row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .ck-step {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0.85;
  }
  .ck-count {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .ck-timeline {
    display: flex;
    gap: 4px;
    padding-left: 24px;
  }
  .ck-dot {
    width: 18px;
    height: 4px;
    border-radius: 2px;
    background: var(--warn-line);
  }
  .ck-dot.done {
    background: var(--green);
  }
  .ck-dot.now {
    background: var(--yellow);
  }
  .ck-files {
    flex-wrap: wrap;
    gap: 6px;
    padding-left: 24px;
  }
  .ck-bar {
    width: 90px;
    height: 6px;
    border-radius: 3px;
    background: var(--warn-line);
    overflow: hidden;
    flex: none;
  }
  .ck-bar span {
    display: block;
    height: 100%;
    background: var(--green);
    transition: width 0.2s;
  }
  .ck-file {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--warn-line);
    background: var(--panel);
    color: var(--text);
    font-size: 12px;
  }
  .ck-file.on {
    border-color: var(--acc);
    color: var(--acc);
  }
  .ck-n {
    font-variant-numeric: tabular-nums;
    color: var(--warn-fg);
    font-weight: 600;
  }
  .ck-review {
    color: var(--acc);
    font-size: 11px;
    font-weight: 600;
  }
  .ck-run {
    max-width: 320px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ck-triv {
    color: var(--green);
    font-size: 11px;
  }
  .ck-reused {
    color: var(--acc);
    font-weight: 600;
  }
  .ck-note {
    font-size: 12px;
    color: var(--acc);
  }
  .ck-rerere {
    margin-left: auto;
  }
  .ck-check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    white-space: nowrap;
  }
  .ck-tag {
    font-size: 10.5px;
    padding: 0 5px;
    border-radius: 4px;
    background: var(--hover);
    color: var(--dim);
  }
</style>
