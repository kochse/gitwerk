<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { RepoInfo, StatusInfo } from '../../../shared/types'
  import { personColor } from '../util'

  interface Props {
    tabs: RepoInfo[]
    /** path of the open repository, null on the start page */
    active: string | null
    status: StatusInfo | null
    onSwitch: (path: string) => void
    onClose: (path: string) => void
    onNew: () => void
    onTabMenu: (t: RepoInfo, e: MouseEvent) => void
    onRepoMenu: (e: MouseEvent) => void
    onBranchMenu: (e: MouseEvent) => void
  }
  let { tabs, active, status, onSwitch, onClose, onNew, onTabMenu, onRepoMenu, onBranchMenu }: Props = $props()
</script>

<div class="rtabs">
  {#each tabs as t (t.path)}
    {#if t.path === active}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="rtab on crumb"
        title={t.path}
        oncontextmenu={(e) => onTabMenu(t, e)}
        onauxclick={(e) => e.button === 1 && onClose(t.path)}
      >
        <button class="crumb-part" onclick={onRepoMenu} title={tr('{path}\nRepository-Menü', { path: t.path })}>
          <span class="repo-ic" style:background={`var(--lane${personColor(t.path)})`}>{t.name[0]?.toUpperCase() ?? '?'}</span>
          <span class="rtab-name">{t.name}</span><span class="chev">▾</span>
        </button>
        <button
          class="crumb-part crumb-branch"
          class:detached={status?.detached}
          onclick={onBranchMenu}
          title={status?.tracking ? tr('verfolgt {tracking}', { tracking: status.tracking }) : tr('kein Upstream')}
        >
          ⎇ {status?.detached ? tr('detached HEAD') : (status?.branch ?? '…')}<span class="chev">▾</span>
        </button>
        <button
          class="rtab-x"
          title={tr('Tab schließen')}
          onclick={(e) => {
            e.stopPropagation()
            onClose(t.path)
          }}>×</button
        >
      </div>
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        class="rtab"
        title={t.path}
        onclick={() => onSwitch(t.path)}
        onauxclick={(e) => e.button === 1 && onClose(t.path)}
        oncontextmenu={(e) => onTabMenu(t, e)}
      >
        <span class="rtab-name">{t.name}</span>
        <button
          class="rtab-x"
          title={tr('Tab schließen')}
          onclick={(e) => {
            e.stopPropagation()
            onClose(t.path)
          }}>×</button
        >
      </div>
    {/if}
  {/each}
  <button class="rtab-add" class:on={!active} title={tr('Weiteres Repository öffnen')} onclick={onNew}>＋</button>
</div>
