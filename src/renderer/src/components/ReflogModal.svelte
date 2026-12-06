<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { DeletedBranch, ReflogEntry, ReflogInfo } from '../../../shared/types'
  import { relTime, fullDate } from '../util'

  interface Props {
    load: () => Promise<ReflogInfo>
    onRestore: (b: DeletedBranch) => void
    onBranch: (e: ReflogEntry) => void
    onCheckout: (e: ReflogEntry) => void
    onReset: (e: ReflogEntry) => void
    /** select the commit in the history (only for reachable commits) */
    onShow: (hash: string) => void
    onClose: () => void
  }
  let { load, onRestore, onBranch, onCheckout, onReset, onShow, onClose }: Props = $props()

  let info = $state.raw<ReflogInfo | null>(null)
  let error = $state<string | null>(null)
  let onlyLost = $state(false)

  $effect(() => {
    load()
      .then((i) => (info = i))
      .catch((e) => (error = (e as Error).message))
  })

  const shown = $derived(info ? (onlyLost ? info.entries.filter((e) => e.lost) : info.entries) : [])
  const lostCount = $derived(info?.entries.filter((e) => e.lost).length ?? 0)

  const ACTION: Record<string, string> = $derived({
    commit: tr('Commit'),
    'commit (initial)': tr('Erster Commit'),
    'commit (amend)': tr('Amend'),
    'commit (merge)': tr('Merge-Commit'),
    checkout: tr('Checkout'),
    reset: tr('Reset'),
    merge: tr('Merge'),
    pull: tr('Pull'),
    'cherry-pick': tr('Cherry-Pick'),
    revert: tr('Revert'),
    branch: tr('Branch')
  })
  function label(a: string): string {
    if (ACTION[a]) return ACTION[a]
    if (a.startsWith('rebase')) return tr('Rebase')
    if (a.startsWith('merge ')) return tr('Merge')
    if (a.startsWith('pull')) return tr('Pull')
    return a
  }

  const date = (ms: number) => fullDate(ms)
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide reflog" onmousedown={(e) => e.stopPropagation()}>
    <h2>{tr('Zeitmaschine')}</h2>
    <p class="dim hint">
      {tr(
        'Jeder Stand, auf dem HEAD in letzter Zeit war (Reflog). Auch Commits, die nach Reset, Rebase oder Amend in keinem Branch mehr stecken, lassen sich hier zurückholen.'
      )}
    </p>

    {#if error}
      <div class="empty">{error}</div>
    {:else if !info}
      <div class="empty"><span class="spin"></span></div>
    {:else}
      {#if info.deleted.length > 0}
        <div class="sec rl-sec">{tr('Gelöschte Branches')}</div>
        <div class="rl-list rl-deleted">
          {#each info.deleted as b (b.name)}
            <div class="rl-row">
              <span class="rl-branch">⑂ {b.name}</span>
              <span class="mono dim">{b.hash.slice(0, 7)}</span>
              <span class="dim rl-msg">{tr('Stand beim letzten Verlassen')}</span>
              <span class="dim" title={date(b.date)}>{relTime(b.date)}</span>
              <span class="rl-acts"><button class="btn small primary" onclick={() => onRestore(b)}>{tr('Wiederherstellen')}</button></span>
            </div>
          {/each}
        </div>
      {/if}

      <div class="sec rl-sec">
        {tr('Verlauf von HEAD')}
        <label class="rl-filter"
          ><input type="checkbox" bind:checked={onlyLost} /> {tr('nur nicht erreichbare ({lostCount})', { lostCount })}</label
        >
      </div>
      <div class="rl-list">
        {#each shown as e (e.selector)}
          <div class="rl-row" class:lost={e.lost}>
            <span class="rl-action">{label(e.action)}</span>
            <span class="mono dim">{e.hash.slice(0, 7)}</span>
            <span class="rl-msg" title="{e.action}: {e.message}{e.subject && e.subject !== e.message ? `\n${e.subject}` : ''}">
              {#if e.lost}<span class="rl-lost" title={tr('Kein Branch und kein Tag enthält diesen Commit mehr')}
                  >{tr('nicht erreichbar')}</span
                >{/if}
              {e.message || e.subject}
            </span>
            <span class="dim" title={date(e.date)}>{relTime(e.date)}</span>
            <span class="rl-acts">
              {#if !e.lost}<button class="iconbtn" title={tr('Im Verlauf zeigen')} onclick={() => onShow(e.hash)}>⌖</button>{/if}
              <button class="iconbtn" title={tr('Neuen Branch auf diesem Stand erstellen')} onclick={() => onBranch(e)}
                >{tr('⑂ Branch')}</button
              >
              <button class="iconbtn" title={tr('Diesen Stand auschecken (detached HEAD)')} onclick={() => onCheckout(e)}
                >{tr('Auschecken')}</button
              >
              <button class="iconbtn" title={tr('Aktuellen Branch auf diesen Stand zurücksetzen')} onclick={() => onReset(e)}
                >{tr('Zurücksetzen')}</button
              >
            </span>
          </div>
        {:else}
          <div class="empty">{onlyLost ? tr('Keine verlorenen Commits') : tr('Noch kein Verlauf')}</div>
        {/each}
      </div>
    {/if}

    <div class="row">
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>{tr('Schließen')}</button>
    </div>
  </div>
</div>
