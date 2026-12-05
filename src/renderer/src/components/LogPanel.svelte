<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { notify } from '../notify.svelte'
  import { fullDate, relTime } from '../util'
</script>

{#if notify.logOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="log-cover" onmousedown={() => (notify.logOpen = false)}></div>
  <div class="log-panel">
    <div class="log-head">
      <b>{tr('Meldungen')}</b>
      <div class="spacer"></div>
      {#if notify.log.length}<button class="btn small" onclick={() => (notify.log = [])}>{tr('Leeren')}</button>{/if}
      <button class="iconbtn" title={tr('Schließen')} onclick={() => (notify.logOpen = false)}>✕</button>
    </div>
    {#if notify.log.length === 0}
      <div class="empty">{tr('Noch keine Meldungen in dieser Sitzung')}</div>
    {:else}
      <div class="log-list">
        {#each notify.log as m (m.id)}
          <div class="log-item" class:ok={m.ok}>
            <span class="log-ico">{m.ok ? '✓' : '⚠'}</span>
            <div class="log-body">
              <div class="log-text">{m.text}</div>
              {#if m.detail}<details>
                  <summary>{tr('Meldung von Git')}</summary>
                  <pre>{m.detail}</pre>
                </details>{/if}
            </div>
            <span class="dim log-time" title={fullDate(m.time)}>{relTime(m.time)}</span>
          </div>
        {/each}
      </div>
    {/if}
  </div>
{/if}
