<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { BisectInfo } from '../../../shared/types'

  interface Props {
    bisect: BisectInfo
    /** subject of the first bad commit, once found */
    foundSubject: string
    busy: boolean
    onShow: (hash: string) => void
    onExplain: (hash: string) => void
    onMark: (what: 'good' | 'bad' | 'skip') => void
    onReset: () => void
  }
  let { bisect, foundSubject, busy, onShow, onExplain, onMark, onReset }: Props = $props()
  const count = $derived(bisect.candidates.filter((c) => !bisect.skipped.includes(c)).length)
</script>

<div class="opbar bisectbar">
  <span class="op-ico">⌖</span>
  <b>{tr('Bisect')}</b>
  {#if bisect.found}
    {@const found = bisect.found}
    <span
      >{tr('Erster schlechter Commit:')} <button class="link mono" onclick={() => onShow(found)}>{found.slice(0, 7)}</button>
      {foundSubject}</span
    >
    <div class="spacer"></div>
    <button class="btn small" onclick={() => onExplain(found)}>{tr('✨ Erklären')}</button>
    <button class="btn small primary" disabled={busy} onclick={onReset}>{tr('Bisect beenden')}</button>
  {:else if !bisect.good.length}
    <span>{tr('Markiere einen Commit, bei dem der Fehler noch nicht auftrat (Rechtsklick → „Als gut markieren“).')}</span>
    <div class="spacer"></div>
    <button class="btn small" disabled={busy} onclick={onReset}>{tr('Abbrechen')}</button>
  {:else}
    <span>
      {tr('Teste den ausgecheckten Commit')}
      {#if bisect.current}{@const cur = bisect.current}<button class="link mono" onclick={() => onShow(cur)}>{cur.slice(0, 7)}</button>{/if}
      {tr('– noch {bisectCount} {p0}, etwa {steps} {p1}', {
        bisectCount: count,
        p0: count === 1 ? tr('Kandidat') : tr('Kandidaten'),
        steps: bisect.steps,
        p1: bisect.steps === 1 ? tr('Schritt') : tr('Schritte')
      })}
    </span>
    <div class="spacer"></div>
    <button class="btn small good" disabled={busy} onclick={() => onMark('good')}>{tr('✓ Gut')}</button>
    <button class="btn small bad" disabled={busy} onclick={() => onMark('bad')}>{tr('✕ Schlecht')}</button>
    <button class="btn small" disabled={busy} onclick={() => onMark('skip')}>{tr('Überspringen')}</button>
    <button class="btn small" disabled={busy} onclick={onReset}>{tr('Beenden')}</button>
  {/if}
</div>
