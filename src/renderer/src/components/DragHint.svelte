<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { drag } from '../dnd.svelte'
</script>

{#if drag.commit && (drag.x || drag.y)}
  <div class="drag-hint" class:ok={!!drag.over} style:left="{drag.x + 18}px" style:top="{drag.y + 16}px">
    {#if drag.over}
      <div><b>{drag.commit.hash.slice(0, 7)}</b> → <b>{drag.over}</b></div>
      <span>{tr('Loslassen: Cherry-pick')}</span>
    {:else}
      <b>{drag.commit.hash.slice(0, 7)}</b><span>{tr('Auf einen lokalen Branch ziehen zum Cherry-picken')}</span>
    {/if}
  </div>
{:else if drag.branch && (drag.x || drag.y)}
  <div class="drag-hint" class:ok={!!drag.over} style:left="{drag.x + 18}px" style:top="{drag.y + 16}px">
    {#if drag.over}
      <div><b>{drag.branch.name}</b> → <b>{drag.over}</b></div>
      <span>{tr('Loslassen: mergen{p0}', { p0: drag.branch.remote ? '' : tr(' oder rebasen') })}</span>
    {:else}
      <b>{drag.branch.name}</b><span>{tr('Auf einen lokalen Branch ziehen')}</span>
    {/if}
  </div>
{/if}
