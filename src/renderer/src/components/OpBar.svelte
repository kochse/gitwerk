<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { Operation } from '../../../shared/types'

  interface Props {
    operation: NonNullable<Operation>
    conflicted: number
    busy: boolean
    onAbort: () => void
    onContinue: () => void
  }
  let { operation, conflicted, busy, onAbort, onContinue }: Props = $props()
  const OP_LABEL = $derived({ merge: tr('Merge'), rebase: tr('Rebase'), 'cherry-pick': tr('Cherry-Pick'), revert: tr('Revert') } as const)
</script>

<div class="opbar">
  <span class="op-ico">⚠</span>
  <b>{tr('{p0} läuft', { p0: OP_LABEL[operation] })}</b>
  {#if conflicted > 0}
    <span>{tr('{p0} – in „Änderungen“ lösen', { p0: conflicted === 1 ? tr('1 Datei mit Konflikten') : tr('{n} Dateien mit Konflikten', { n: conflicted }) })}</span>
  {:else}
    <span>{tr('Alle Konflikte gelöst')}</span>
  {/if}
  <div class="spacer"></div>
  <button class="btn" disabled={busy} onclick={onAbort}>{tr('Abbrechen')}</button>
  <button class="btn primary" disabled={busy || conflicted > 0} onclick={onContinue}>{tr('Fortsetzen')}</button>
</div>
