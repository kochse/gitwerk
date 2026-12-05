<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { RemoteProgress } from '../../../shared/types'

  let { progress, onCancel }: { progress: RemoteProgress; onCancel: () => void } = $props()
</script>

{#if progress}
  <div class="progress" title={progress.stage || progress.label}>
    <span class="progress-label"
      >{progress.label}{#if progress.stage}
        · {progress.stage}{/if}{#if progress.percent !== null}
        {progress.percent} %{/if}</span
    >
    <span class="progress-bar"><span class:indet={progress.percent === null} style:width="{progress.percent ?? 30}%"></span></span>
    <button class="iconbtn" title={tr('Abbrechen')} onclick={onCancel}>✕</button>
  </div>
{/if}
