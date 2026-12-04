<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'

  interface Props {
    title: string
    text: string
    hint?: string
    onCopy: (text: string) => void
    onClose: () => void
    /** a main action instead of "Kopieren" (copy stays as a secondary button) */
    action?: { label: string; run: (text: string) => void }
  }
  let { title, text, hint, onCopy, onClose, action }: Props = $props()
  let value = $state(untrack(() => text))
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide text-modal" onmousedown={(e) => e.stopPropagation()}>
    <h2>{title}</h2>
    {#if hint}<p class="dim hint">{hint}</p>{/if}
    <textarea class="input text-out mono" bind:value></textarea>
    <div class="row">
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>{tr('Schließen')}</button>
      {#if action}
        <button class="btn" onclick={() => onCopy(value)}>{tr('Kopieren')}</button>
        <button class="btn primary" disabled={!value.trim()} onclick={() => action.run(value)}>{action.label}</button>
      {:else}
        <button class="btn primary" onclick={() => onCopy(value)}>{tr('Kopieren')}</button>
      {/if}
    </div>
  </div>
</div>
