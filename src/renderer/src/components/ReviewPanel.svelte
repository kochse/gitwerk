<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { ReviewFinding, ReviewScope } from '../../../shared/types'

  interface Props {
    summary: string
    findings: ReviewFinding[]
    scope: ReviewScope
    truncated: boolean
    /** the finding shown in the diff */
    active: ReviewFinding | null
    onOpen: (f: ReviewFinding) => void
    onClose: () => void
  }
  let { summary, findings, scope, truncated, active, onOpen, onClose }: Props = $props()
  const ICON = { error: '✕', warning: '⚠', info: 'ℹ' } as const
  let open = $state(true)
</script>

<div class="review" class:collapsed={!open}>
  <div class="review-head">
    <button class="review-toggle" onclick={() => (open = !open)} title={open ? tr('Einklappen') : tr('Ausklappen')}
      >{open ? '▾' : '▸'}</button
    >
    <b>{tr('KI-Review')}</b>
    <span class="dim">{scope.kind === 'staged' ? tr('gestagte Änderungen') : tr('ungepushte Commits')}</span>
    {#if findings.length}
      <span class="badge">{findings.length}</span>
    {:else}
      <span class="review-ok">{tr('✓ nichts gefunden')}</span>
    {/if}
    <span class="spacer"></span>
    <button class="iconbtn" title={tr('Review schließen')} onclick={onClose}>×</button>
  </div>
  {#if open}
    {#if summary}<p class="review-summary">{summary}</p>{/if}
    {#if truncated}<p class="dim review-summary">{tr('Großer Diff – Claude hat nur den Anfang gesehen.')}</p>{/if}
    <div class="review-list">
      {#each findings as f, i (i)}
        <button class="review-item sev-{f.severity}" class:on={active === f} onclick={() => onOpen(f)} title={tr('Im Diff zeigen')}>
          <span class="sev">{ICON[f.severity]}</span>
          <span class="review-text">
            <span class="mono dim">{f.path}{f.line ? `:${f.line}` : ''}</span>
            <span
              >{f.message}{#if f.local}<em class="dim"> {tr('(lokale Prüfung)')}</em>{/if}</span
            >
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>
