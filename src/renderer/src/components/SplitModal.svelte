<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'
  import type { SplitCommit, SplitItem } from '../../../shared/types'

  interface Props {
    commits: SplitCommit[]
    items: SplitItem[]
    truncated: boolean
    onSubmit: (commits: SplitCommit[]) => void
    onClose: () => void
  }
  let { commits, items, truncated, onSubmit, onClose }: Props = $props()

  // editable copy; items can be moved between commits
  let plan = $state<SplitCommit[]>(untrack(() => commits.map((c) => ({ ...c, items: [...c.items] }))))
  const byId = $derived(new Map(items.map((i) => [i.id, i])))
  const valid = $derived(plan.filter((c) => c.items.length > 0).every((c) => c.summary.trim()) && plan.some((c) => c.items.length > 0))

  function moveItem(id: string, from: number, to: number) {
    if (to === from) return
    plan[from].items = plan[from].items.filter((x) => x !== id)
    if (to === plan.length) plan.push({ summary: '', body: '', items: [id] })
    else plan[to].items.push(id)
  }

  function submit() {
    onSubmit(plan.filter((c) => c.items.length > 0).map((c) => ({ summary: c.summary.trim(), body: c.body.trim(), items: c.items })))
    onClose()
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onClose()} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide" onmousedown={(e) => e.stopPropagation()}>
    <h2>{tr('✨ Vorschlag: {p0}', { p0: plan.length === 1 ? tr('1 Commit') : tr('{n} Commits', { n: plan.length }) })}</h2>
    <p class="dim hint">
      {tr(
        'Claude hat die Änderungen gruppiert. Nachrichten lassen sich bearbeiten, Hunks per Auswahl in einen anderen Commit verschieben. Die Commits entstehen von oben nach unten; „Rückgängig“ macht alle zusammen rückgängig.'
      )}
      {#if truncated}<br />{tr('Sehr viele Änderungen – Claude hat nicht jeden Hunk vollständig gesehen.')}{/if}
    </p>
    <div class="split-list">
      {#each plan as c, ci (ci)}
        {#if c.items.length > 0}
          <div class="split-commit">
            <div class="split-head">
              <span class="split-n">{ci + 1}</span>
              <input class="input" placeholder={tr('Zusammenfassung')} bind:value={c.summary} />
            </div>
            <textarea class="input" placeholder={tr('Beschreibung (optional)')} bind:value={c.body} rows={c.body ? 3 : 1}></textarea>
            {#each c.items as id (id)}
              {@const it = byId.get(id)}
              <div class="split-item">
                <span class="mono">{it?.path ?? id}</span>
                <span class="dim mono">{it?.label}</span>
                <span class="spacer"></span>
                <select
                  class="btn small"
                  value={ci}
                  onchange={(e) => moveItem(id, ci, Number(e.currentTarget.value))}
                  title={tr('In einen anderen Commit verschieben')}
                >
                  {#each plan as _, k (k)}{#if plan[k].items.length > 0 || k === ci}<option value={k}
                        >{tr('Commit {p0}', { p0: k + 1 })}</option
                      >{/if}{/each}
                  <option value={plan.length}>{tr('Neuer Commit')}</option>
                </select>
              </div>
            {/each}
          </div>
        {/if}
      {/each}
    </div>
    <div class="row">
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>{tr('Abbrechen')}</button>
      <button class="btn primary" disabled={!valid} onclick={submit}>{tr('Commits erstellen')}</button>
    </div>
  </div>
</div>
