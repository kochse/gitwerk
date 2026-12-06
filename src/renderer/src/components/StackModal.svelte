<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { BranchStack, PullRequest } from '../../../shared/types'

  interface Props {
    load: () => Promise<BranchStack[]>
    pulls?: PullRequest[]
    onCheckout: (branch: string) => void
    onRestack: (branches: string[]) => Promise<void>
    onPushStack: (branches: string[]) => Promise<void>
    onCreateOnStack: (parent: string) => void
    onSyncPrBase?: (prNumber: number, base: string) => Promise<void>
    onClose: () => void
  }
  let { load, pulls = [], onCheckout, onRestack, onPushStack, onCreateOnStack, onSyncPrBase, onClose }: Props = $props()

  let stacks = $state<BranchStack[]>([])
  let loading = $state(true)
  let error = $state<string | null>(null)
  let busyIdx = $state<number | null>(null)

  async function refresh() {
    loading = true
    error = null
    try {
      stacks = await load()
    } catch (e) {
      error = (e as Error).message
    } finally {
      loading = false
    }
  }

  $effect(() => {
    refresh()
  })

  const prFor = (branch: string) => pulls.find((p) => p.branch === branch) ?? null

  async function runRestack(idx: number, s: BranchStack) {
    busyIdx = idx
    try {
      await onRestack([s.base, ...s.branches.map((b) => b.name)])
      await refresh()
    } finally {
      busyIdx = null
    }
  }

  async function runPush(idx: number, s: BranchStack) {
    busyIdx = idx
    try {
      await onPushStack(s.branches.map((b) => b.name))
    } finally {
      busyIdx = null
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onclick={onClose}>
  <div class="modal wide" onclick={(e) => e.stopPropagation()}>
    <div class="modal-head">
      <div>
        <h2>{tr('⧉ Stacked Branches')}</h2>
        <p class="dim">
          {tr(
            'Aufeinander aufbauende Feature-Branches erkennen, mit einem Klick restacken und geschlossen per Force-Push-with-Lease pushen.'
          )}
        </p>
      </div>
      <button class="iconbtn" onclick={onClose} title={tr('Schließen (Esc)')}>✕</button>
    </div>

    {#if loading}
      <div class="empty"><span class="spin"></span></div>
    {:else if error}
      <div class="empty">{error}</div>
    {:else if stacks.length === 0}
      <div class="empty">{tr('Keine Feature-Branches relativ zum Standard-Branch gefunden.')}</div>
    {:else}
      <div class="stack-list">
        {#each stacks as s, idx (s.base + ':' + s.branches.map((b) => b.name).join('/'))}
          {@const needsAny = s.branches.some((b) => b.needsRestack)}
          <div class="stack-card">
            <div class="stack-head">
              <span class="chip-mini">⎇ {s.base}</span>
              <span class="dim">{tr('{n} Branches im Stack', { n: s.branches.length })}</span>
              {#if needsAny}<span class="badge-warn">{tr('Restack nötig')}</span>{:else}<span class="badge-ok">✓ {tr('Aktuell')}</span>{/if}
              <span class="spacer"></span>
              <button class="btn small primary" disabled={busyIdx !== null} onclick={() => runRestack(idx, s)}>
                {#if busyIdx === idx}<span class="spin"></span>{:else}{tr('↻ Stack restacken')}{/if}
              </button>
              <button
                class="btn small"
                disabled={busyIdx !== null}
                onclick={() => runPush(idx, s)}
                title={tr('Alle Branches im Stack mit --force-with-lease pushen')}
              >
                {tr('⇡ Stack pushen')}
              </button>
            </div>
            <div class="stack-chain">
              {#each s.branches as b, bi (b.name)}
                {@const pr = prFor(b.name)}
                <div
                  class="stack-node"
                  class:current={b.current}
                  style:padding-left="{12 + bi * 16}px"
                  ondblclick={() => !b.current && (onCheckout(b.name), onClose())}
                >
                  <span class="stack-arrow">↳</span>
                  <button class="link mono" onclick={() => (onCheckout(b.name), onClose())}>{b.name}</button>
                  <span class="dim mono">+{b.ahead}</span>
                  {#if b.behindParent > 0}
                    <span class="badge-warn">{tr('↓{n} hinter {parent}', { n: b.behindParent, parent: b.parent })}</span>
                  {/if}
                  {#if pr}
                    <span class="chip-mini">PR #{pr.number} → {pr.base}</span>
                    {#if pr.base !== b.parent && onSyncPrBase}
                      <button
                        class="btn small"
                        onclick={() => onSyncPrBase(pr.number, b.parent)}
                        title={tr('PR-Zielbranch auf GitHub auf „{parent}“ setzen', { parent: b.parent })}
                      >
                        {tr('PR-Base → {parent}', { parent: b.parent })}
                      </button>
                    {/if}
                  {/if}
                  <span class="spacer"></span>
                  <button
                    class="btn small"
                    onclick={() => (onCreateOnStack(b.name), onClose())}
                    title={tr('Neuen Branch auf „{name}“ stapeln', { name: b.name })}
                  >
                    {tr('+ Branch darauf')}
                  </button>
                </div>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
