<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { closeToast, notify } from '../notify.svelte'
</script>

<div class="toasts">
  {#each notify.toasts as t (t.id)}
    <div class="toast" class:ok={t.ok}>
      <button class="toast-x" title={tr('Schließen')} onclick={() => closeToast(t.id)}>×</button>
      <div class="toast-text">{t.text}</div>
      {#if t.actions?.length}
        <div class="toast-acts">
          {#each t.actions as a (a.label)}
            <button class="btn small" onclick={() => (closeToast(t.id), a.run())}>{a.label}</button>
          {/each}
        </div>
      {/if}
      {#if t.detail}
        <details>
          <summary>{tr('Meldung von Git')}</summary>
          <pre>{t.detail}</pre>
        </details>
      {/if}
    </div>
  {/each}
</div>
