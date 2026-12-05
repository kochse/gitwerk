<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { LocalCheck, LocalCheckStatus, LocalChecksInfo, LocalChecksRun } from '../../../shared/types'
  import { CONFIG_PATH, parseChecksConfig, serializeChecksConfig, STATUS_CONTEXT } from '../../../shared/localChecks'
  import { prefs, setPref } from '../prefs.svelte'

  interface Props {
    info: LocalChecksInfo | null
    run: LocalChecksRun | null
    onStart: () => void
    onStop: () => void
    onSave: (checks: LocalCheck[]) => Promise<void>
    onCopy: (text: string) => void
    onClose: () => void
  }
  let { info, run, onStart, onStop, onSave, onCopy, onClose }: Props = $props()

  const configured = $derived(info?.checks ?? null)
  /** the editor is open: always without a configuration, else on demand */
  let editing = $state(false)
  let text = $state('')
  let error = $state<string | null>(null)
  let saving = $state(false)
  const showEditor = $derived(editing || (!!info && !configured))

  // fill the editor with the configuration, or with the suggestion from the workflows
  let filledFor: LocalChecksInfo | null = null
  $effect(() => {
    const i = info
    if (!i || i === filledFor) return
    filledFor = i
    text = serializeChecksConfig(i.checks ?? (i.suggestion.length ? i.suggestion : [{ name: 'test', run: 'npm test' }]))
  })

  async function save() {
    error = null
    let list: LocalCheck[]
    try {
      list = parseChecksConfig(text)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      return
    }
    saving = true
    try {
      await onSave(list)
      editing = false
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    } finally {
      saving = false
    }
  }

  // the checks as the list shows them: from the run, else from the configuration
  const rows = $derived<{ name: string; run: string; status: LocalCheckStatus | null; secs: string }[]>(
    run
      ? run.checks.map((c) => ({
          name: c.name,
          run: c.run,
          status: c.status,
          secs: c.startedAt ? (((c.endedAt ?? now) - c.startedAt) / 1000).toFixed(1) + ' s' : ''
        }))
      : (configured ?? []).map((c) => ({ name: c.name, run: c.run, status: null, secs: '' }))
  )
  const ICON: Record<LocalCheckStatus, string> = { pending: '○', running: '◌', success: '✓', failure: '✕', skipped: '–', stopped: '■' }

  let now = $state(Date.now())
  $effect(() => {
    if (!run?.running) return
    const t = setInterval(() => (now = Date.now()), 500)
    return () => clearInterval(t)
  })

  let log = $state<HTMLElement | null>(null)
  let follow = $state(true)
  $effect(() => {
    void run?.log.length
    if (log && follow) queueMicrotask(() => log && (log.scrollTop = log.scrollHeight))
  })
  const onScroll = () => log && (follow = log.scrollHeight - log.scrollTop - log.clientHeight < 40)

  const outcome = $derived(
    !run
      ? ''
      : run.running
        ? tr('läuft')
        : run.outcome === 'success'
          ? tr('bestanden')
          : run.outcome === 'failure'
            ? tr('fehlgeschlagen')
            : run.outcome === 'stopped'
              ? tr('abgebrochen')
              : tr('Fehler')
  )
  function elapsed(r: LocalChecksRun): string {
    const sec = Math.max(0, Math.round(((r.endedAt ?? now) - r.startedAt) / 1000))
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide checks-modal" onmousedown={(e) => e.stopPropagation()}>
    <div class="row checks-head">
      <h2>{tr('✓ Lokale Checks')}</h2>
      {#if run}
        <span class="checks-badge {run.running ? 'run' : run.outcome}"
          >{#if run.running}<span class="spin"></span>{/if}{outcome}</span
        >
        <span class="dim checks-meta">{run.sha.slice(0, 8)}{run.branch ? ` · ${run.branch}` : ''} · {elapsed(run)}</span>
      {/if}
      <div class="spacer"></div>
      {#if configured && !run?.running}
        <button class="btn small" onclick={() => (editing = !editing)}
          >{editing ? tr('Bearbeiten beenden') : tr('Konfiguration bearbeiten')}</button
        >
      {/if}
    </div>

    {#if info?.configError}<p class="checks-error">{info.configError}</p>{/if}

    {#if showEditor}
      {#if !configured}
        <p>
          {#if info?.suggestion.length}
            {tr('Noch keine {file}. Vorschlag aus den run:-Schritten in .github/workflows – prüfen, anpassen und übernehmen:', {
              file: CONFIG_PATH
            })}
          {:else}
            {tr('Noch keine {file}. Lege fest, welche Kommandos geprüft werden:', { file: CONFIG_PATH })}
          {/if}
        </p>
      {/if}
      <textarea class="mono checks-editor" spellcheck="false" bind:value={text} aria-label={CONFIG_PATH}></textarea>
      {#if error}<p class="checks-error">{error}</p>{/if}
      <p class="dim hint">
        {tr('Jeder Check ist ein Shell-Kommando. Gitwerk führt nur diese Kommandos aus, keine GitHub Actions („uses:“).')}
      </p>
    {:else if rows.length}
      <ul class="checks-list">
        {#each rows as c, i (i)}
          <li class="check-item {c.status ?? ''}" title={c.run}>
            <span class="check-ico"
              >{#if c.status === 'running'}<span class="spin"></span>{:else}{c.status ? ICON[c.status] : '•'}{/if}</span
            >
            <span class="check-name">{c.name}</span>
            <code class="check-run dim">{c.run.split('\n')[0]}</code>
            <span class="dim check-time">{c.secs}</span>
          </li>
        {/each}
      </ul>
      {#if run}
        {#if run.error}<p class="checks-error">{run.error}</p>{/if}
        <pre class="mono checks-log" bind:this={log} onscroll={onScroll}>{run.log}</pre>
        {#if run.report.message}<p class="dim hint checks-report {run.report.state}">{run.report.message}</p>{/if}
      {:else}
        <p class="dim hint">
          {tr(
            'Geprüft wird der aktuelle Commit (HEAD) in einem temporären Worktree – nicht committete Änderungen zählen nicht. Mit GitHub-Remote und Token meldet Gitwerk das Ergebnis als Status „{context}“.',
            { context: STATUS_CONTEXT }
          )}
        </p>
      {/if}
    {/if}

    <label class="st-check checks-prepush"
      ><input type="checkbox" checked={prefs.checksBeforePush} onchange={(e) => setPref('checksBeforePush', e.currentTarget.checked)} />
      {tr('Vor jedem Push ausführen')}</label
    >

    <div class="row">
      {#if run?.log && !showEditor}<button class="btn" onclick={() => onCopy(run!.log)}>{tr('Log kopieren')}</button>{/if}
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>{run?.running ? tr('Im Hintergrund weiterlaufen lassen') : tr('Schließen')}</button>
      {#if showEditor}
        <button class="btn primary" disabled={saving} onclick={save}>{configured ? tr('Speichern') : tr('Übernehmen')}</button>
      {:else if run?.running}
        <button class="btn danger" onclick={onStop}>{tr('Checks abbrechen')}</button>
      {:else}
        <button class="btn primary" disabled={!configured?.length} onclick={onStart}
          >{run ? tr('Erneut ausführen') : tr('Checks ausführen')}</button
        >
      {/if}
    </div>
  </div>
</div>

<style>
  .checks-modal {
    width: min(820px, 94vw);
    height: min(640px, 86vh);
  }
  .checks-head {
    align-items: center;
    gap: 10px;
  }
  .checks-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--line);
  }
  .checks-badge.run {
    color: var(--acc);
    border-color: var(--acc);
  }
  .checks-badge.success {
    color: var(--ok-fg);
    border-color: var(--ok-line);
  }
  .checks-badge.failure,
  .checks-badge.error,
  .checks-badge.stopped {
    color: var(--err-fg);
    border-color: var(--err-line);
  }
  .checks-meta {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .checks-error {
    color: var(--err-fg);
    white-space: pre-wrap;
    margin: 0;
  }
  .checks-editor {
    flex: 1;
    min-height: 160px;
    resize: none;
    font-size: 12px;
    padding: 8px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--bg);
    color: var(--fg);
  }
  .checks-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 30%;
    overflow: auto;
  }
  .check-item {
    display: grid;
    grid-template-columns: 16px auto 1fr auto;
    gap: 8px;
    align-items: baseline;
    font-size: 12.5px;
    padding: 2px 4px;
  }
  .check-ico {
    text-align: center;
    color: var(--dim);
  }
  .check-item.success .check-ico {
    color: var(--ok-fg);
  }
  .check-item.failure .check-ico,
  .check-item.failure .check-name,
  .check-item.stopped .check-ico {
    color: var(--err-fg);
  }
  .check-item.running .check-name {
    color: var(--acc);
  }
  .check-item.skipped .check-name {
    color: var(--dim);
  }
  .check-run {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
  }
  .check-time {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .checks-log {
    flex: 1;
    min-height: 0;
    overflow: auto;
    margin: 0;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 8px;
    font-size: 11.5px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .checks-report.failed {
    color: var(--err-fg);
  }
  .checks-prepush {
    font-size: 12.5px;
  }
</style>
