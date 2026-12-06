<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { ShipCommand, ShipState } from '../../../shared/types'
  import { shipLabel, shipOutcome } from '../ship'

  interface Props {
    /** the last run of this repository, null if Claude Code never ran here */
    ship: ShipState | null
    /** the command about to be started; null shows the last run */
    intent: ShipCommand | null
    branch: string | null
    onStart: (command: ShipCommand) => void
    onResume: (message: string) => void
    onResumeInTerminal: () => void
    onShowLast: () => void
    onStop: () => void
    onOpenUrl: (url: string) => void
    onCopy: (text: string) => void
    onClose: () => void
  }
  let { ship, intent, branch, onStart, onResume, onResumeInTerminal, onShowLast, onStop, onOpenUrl, onCopy, onClose }: Props = $props()

  /** the intro of a command is shown unless a run is going (that one is shown then) */
  const showIntro = $derived(!ship || (!!intent && !ship.running))
  const command = $derived<ShipCommand>(showIntro ? (intent ?? 'ship') : (ship?.command ?? 'ship'))
  const label = $derived(shipLabel(command))
  let message = $state('')
  const canResume = $derived(!!ship && !ship.running && !!ship.sessionId)
  function resume() {
    onResume(message)
    message = ''
  }

  let list = $state<HTMLElement | null>(null)
  let follow = $state(true)
  let now = $state(Date.now())

  $effect(() => {
    if (!ship?.running) return
    const t = setInterval(() => (now = Date.now()), 1000)
    return () => clearInterval(t)
  })

  // keep the newest entry in view unless the user scrolled up
  $effect(() => {
    void ship?.entries.length
    if (list && follow) queueMicrotask(() => list && (list.scrollTop = list.scrollHeight))
  })
  function onScroll() {
    if (list) follow = list.scrollHeight - list.scrollTop - list.clientHeight < 40
  }

  function elapsed(s: ShipState): string {
    const sec = Math.max(0, Math.round(((s.endedAt ?? now) - s.startedAt) / 1000))
    const h = Math.floor(sec / 3600)
    const m = Math.floor((sec % 3600) / 60)
    const r = sec % 60
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
  }
  const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const ICON = { start: '▸', text: '✦', tool: '›', status: '•', result: '✓', error: '✕' } as const

  const outcomeLabel = $derived(ship ? shipOutcome(ship) : '')
  const asText = () => (ship?.entries ?? []).map((e) => `[${time(e.time)}] ${e.text}${e.detail ? '\n' + e.detail : ''}`).join('\n')
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide ship-modal" onmousedown={(e) => e.stopPropagation()}>
    <div class="row ship-head">
      <h2>{tr('🚀 Claude Code {cmd}', { cmd: label })}</h2>
      {#if ship && !showIntro}
        <span class="ship-badge {ship.running ? 'run' : ship.outcome}"
          >{#if ship.running}<span class="spin"></span>{/if}{outcomeLabel}</span
        >
        <span class="dim ship-time">{elapsed(ship)}</span>
      {/if}
      <div class="spacer"></div>
      {#if ship?.prUrl && !showIntro}
        {@const url = ship.prUrl}
        <button class="btn small" onclick={() => onOpenUrl(url)} title={url}
          >⇄ {tr('Pull Request #{n}', { n: url.split('/').pop() })}</button
        >
      {/if}
    </div>

    {#if showIntro}
      <p class="ship-intro">
        {#if command === 'steward'}
          {tr(
            'Claude Code betreut den bestehenden Pull Request von „{branch}“: es behebt CI-Fehler, löst Konflikte und arbeitet Review-Kommentare ab, bis der Pull Request gemerged oder geschlossen ist. Vorab gibt es kein Review. Gemerged wird nie automatisch.',
            { branch: branch ?? 'HEAD' }
          )}
        {:else if command === 'resolve'}
          {tr(
            'Claude Code löst die Konflikte in allen betroffenen Dateien. Es committet nichts, setzt den Merge oder Rebase nicht fort und pusht nicht: du prüfst danach jede Datei im Konflikt-Editor und markierst sie als gelöst.'
          )}
        {:else if command === 'fixci'}
          {tr(
            'Claude Code sucht den fehlgeschlagenen CI-Check von „{branch}“, liest die Logs, behebt die Ursache, committet die Korrektur und pusht sie. Gemerged und force-gepusht wird nicht.',
            { branch: branch ?? 'HEAD' }
          )}
        {:else}
          {tr(
            'Claude Code committet und pusht die Arbeit auf „{branch}“, öffnet einen Pull Request, falls es noch keinen gibt, und reviewt die Änderung. Danach kümmert es sich um CI-Fehler und Review-Kommentare, bis der Pull Request gemerged oder geschlossen ist. Gemerged wird nie automatisch.',
            { branch: branch ?? 'HEAD' }
          )}
        {/if}
      </p>
      <p class="dim hint">
        {tr(
          'Läuft im Hintergrund mit `claude -p` im Auto-Modus: Routinebefehle werden ohne Rückfrage ausgeführt, riskante blockiert. Deine eigenen Claude-Code-Regeln gelten weiter.'
        )}
      </p>
      {#if ship}<p>
          <button class="btn small" onclick={onShowLast}
            >{tr('Letzten Lauf anzeigen ({cmd}, {outcome})', { cmd: shipLabel(ship.command), outcome: outcomeLabel })}</button
          >
        </p>{/if}
    {:else if ship}
      {#if ship.running && ship.status}<p class="ship-status">{ship.status}</p>{/if}
      <div class="ship-log mono" bind:this={list} onscroll={onScroll}>
        {#each ship.entries as e, i (i)}
          <div class="ship-entry {e.kind}">
            <span class="ship-ico">{ICON[e.kind]}</span>
            <span class="ship-t dim">{time(e.time)}</span>
            <div class="ship-body">
              <div class="ship-text">{e.text}</div>
              {#if e.detail}<pre class="ship-detail">{e.detail}</pre>{/if}
            </div>
          </div>
        {/each}
      </div>
      {#if !ship.running && ship.costUsd !== null}<p class="dim hint">
          {tr('Kosten laut Claude Code: {cost} US-$', { cost: ship.costUsd.toFixed(2) })}
        </p>{/if}
      {#if canResume}
        <div class="row ship-resume">
          <input
            class="ship-msg"
            placeholder={tr('Nachricht an Claude zum Fortsetzen (optional)…')}
            bind:value={message}
            onkeydown={(e) => e.key === 'Enter' && !e.isComposing && resume()}
          />
          <button class="btn" onclick={onResumeInTerminal} title={tr('Öffnet das Terminal mit „claude --resume“ im Repository-Ordner')}
            >{tr('Im Terminal fortsetzen')}</button
          >
          <button class="btn primary" onclick={resume}>{tr('Fortsetzen')}</button>
        </div>
      {/if}
    {/if}

    <div class="row">
      {#if ship?.entries.length && !showIntro}<button class="btn" onclick={() => onCopy(asText())}>{tr('Verlauf kopieren')}</button>{/if}
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>{ship?.running ? tr('Im Hintergrund weiterlaufen lassen') : tr('Schließen')}</button>
      {#if ship?.running}
        <button class="btn danger" onclick={onStop}>{tr('{cmd} abbrechen', { cmd: label })}</button>
      {:else if showIntro}
        <button class="btn primary" disabled={!branch && command !== 'resolve'} onclick={() => onStart(command)}
          >{command === 'fixci' ? tr('CI-Reparatur starten') : tr('{cmd} starten', { cmd: label })}</button
        >
      {:else}
        <button class="btn" disabled={!branch && command !== 'resolve'} onclick={() => onStart(command)}
          >{tr('Neu starten: {cmd}', { cmd: label })}</button
        >
      {/if}
    </div>
  </div>
</div>

<style>
  .ship-modal {
    width: min(820px, 94vw);
    height: min(640px, 86vh);
  }
  .ship-head {
    align-items: center;
    gap: 10px;
  }
  .ship-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--line);
  }
  .ship-badge.run {
    color: var(--acc);
    border-color: var(--acc);
  }
  .ship-badge.success {
    color: var(--ok-fg);
    border-color: var(--ok-line);
  }
  .ship-badge.error,
  .ship-badge.stopped {
    color: var(--err-fg);
    border-color: var(--err-line);
  }
  .ship-time {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .ship-intro {
    line-height: 1.5;
  }
  .ship-status {
    font-size: 12.5px;
    color: var(--dim);
    margin: -4px 0 0;
  }
  .ship-log {
    flex: 1;
    min-height: 0;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: 8px;
    padding: 8px;
    font-size: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .ship-entry {
    display: grid;
    grid-template-columns: 14px auto 1fr;
    gap: 8px;
    align-items: baseline;
  }
  .ship-ico {
    text-align: center;
    color: var(--dim);
  }
  .ship-t {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  .ship-body {
    min-width: 0;
  }
  .ship-text {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .ship-entry.tool .ship-text {
    color: var(--dim);
  }
  .ship-entry.text .ship-ico {
    color: var(--ai-fg);
  }
  .ship-entry.result .ship-ico,
  .ship-entry.result .ship-text {
    color: var(--ok-fg);
  }
  .ship-entry.error .ship-ico,
  .ship-entry.error .ship-text {
    color: var(--err-fg);
  }
  .ship-resume {
    gap: 8px;
  }
  .ship-msg {
    flex: 1;
    min-width: 0;
  }
  .ship-detail {
    margin: 2px 0 0;
    max-height: 160px;
    overflow: auto;
    font-size: 11px;
    color: var(--dim);
    white-space: pre-wrap;
  }
</style>
