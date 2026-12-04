<script lang="ts">
  import type { DeletedBranch, ReflogEntry, ReflogInfo } from '../../../shared/types'
  import { relTime } from '../util'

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

  const ACTION: Record<string, string> = {
    commit: 'Commit',
    'commit (initial)': 'Erster Commit',
    'commit (amend)': 'Amend',
    'commit (merge)': 'Merge-Commit',
    checkout: 'Checkout',
    reset: 'Reset',
    merge: 'Merge',
    pull: 'Pull',
    'cherry-pick': 'Cherry-Pick',
    revert: 'Revert',
    branch: 'Branch',
  }
  function label(a: string): string {
    if (ACTION[a]) return ACTION[a]
    if (a.startsWith('rebase')) return 'Rebase'
    if (a.startsWith('merge ')) return 'Merge'
    if (a.startsWith('pull')) return 'Pull'
    return a
  }

  const date = (ms: number) => new Date(ms).toLocaleString('de-DE')
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide reflog" onmousedown={(e) => e.stopPropagation()}>
    <h2>Zeitmaschine</h2>
    <p class="dim hint">
      Jeder Stand, auf dem HEAD in letzter Zeit war (Reflog). Auch Commits, die nach Reset, Rebase oder Amend in keinem Branch mehr
      stecken, lassen sich hier zurückholen.
    </p>

    {#if error}
      <div class="empty">{error}</div>
    {:else if !info}
      <div class="empty"><span class="spin"></span></div>
    {:else}
      {#if info.deleted.length > 0}
        <div class="sec rl-sec">Gelöschte Branches</div>
        <div class="rl-list rl-deleted">
          {#each info.deleted as b (b.name)}
            <div class="rl-row">
              <span class="rl-branch">⑂ {b.name}</span>
              <span class="mono dim">{b.hash.slice(0, 7)}</span>
              <span class="dim rl-msg">Stand beim letzten Verlassen</span>
              <span class="dim" title={date(b.date)}>{relTime(b.date)}</span>
              <span class="rl-acts"><button class="btn small primary" onclick={() => onRestore(b)}>Wiederherstellen</button></span>
            </div>
          {/each}
        </div>
      {/if}

      <div class="sec rl-sec">
        Verlauf von HEAD
        <label class="rl-filter"><input type="checkbox" bind:checked={onlyLost} /> nur nicht erreichbare ({lostCount})</label>
      </div>
      <div class="rl-list">
        {#each shown as e (e.selector)}
          <div class="rl-row" class:lost={e.lost}>
            <span class="rl-action">{label(e.action)}</span>
            <span class="mono dim">{e.hash.slice(0, 7)}</span>
            <span class="rl-msg" title="{e.action}: {e.message}{e.subject && e.subject !== e.message ? `\n${e.subject}` : ''}">
              {#if e.lost}<span class="rl-lost" title="Kein Branch und kein Tag enthält diesen Commit mehr">nicht erreichbar</span>{/if}
              {e.message || e.subject}
            </span>
            <span class="dim" title={date(e.date)}>{relTime(e.date)}</span>
            <span class="rl-acts">
              {#if !e.lost}<button class="iconbtn" title="Im Verlauf zeigen" onclick={() => onShow(e.hash)}>⌖</button>{/if}
              <button class="iconbtn" title="Neuen Branch auf diesem Stand erstellen" onclick={() => onBranch(e)}>⑂ Branch</button>
              <button class="iconbtn" title="Diesen Stand auschecken (detached HEAD)" onclick={() => onCheckout(e)}>Auschecken</button>
              <button class="iconbtn" title="Aktuellen Branch auf diesen Stand zurücksetzen" onclick={() => onReset(e)}>Zurücksetzen</button>
            </span>
          </div>
        {:else}
          <div class="empty">{onlyLost ? 'Keine verlorenen Commits' : 'Noch kein Verlauf'}</div>
        {/each}
      </div>
    {/if}

    <div class="row">
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>Schließen</button>
    </div>
  </div>
</div>
