<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'
  import type { Commit, RebaseAction, RebaseStep } from '../../../shared/types'

  interface Props {
    branch: string
    /** commits from the chosen one to HEAD, oldest first */
    commits: Commit[]
    onSubmit: (steps: RebaseStep[]) => void
    onClose: () => void
  }
  let { branch, commits, onSubmit, onClose }: Props = $props()

  interface Row {
    c: Commit
    action: RebaseAction
    message: string
  }

  // shown newest first like the history; git gets them oldest first
  let rows = $state<Row[]>(untrack(() => [...commits].reverse().map((c) => ({ c, action: 'pick' as RebaseAction, message: c.subject }))))
  let dragIndex = $state<number | null>(null)
  let overIndex = $state<number | null>(null)

  const ACTIONS: { value: RebaseAction; label: string; title: string }[] = $derived([
    { value: 'pick', label: tr('Behalten'), title: tr('Commit unverändert übernehmen') },
    { value: 'reword', label: tr('Umbenennen'), title: tr('Commit übernehmen, Nachricht ändern') },
    {
      value: 'squash',
      label: tr('Zusammenfassen'),
      title: tr('Mit dem Commit darunter (älter) zusammenfassen, Nachrichten werden kombiniert')
    },
    { value: 'fixup', label: tr('Fixup'), title: tr('Mit dem Commit darunter zusammenfassen, diese Nachricht verwerfen') },
    { value: 'drop', label: tr('Löschen'), title: tr('Commit entfernen') }
  ])

  /** oldest first, as git applies them */
  const steps = $derived<RebaseStep[]>(
    [...rows].reverse().map((r) => ({ hash: r.c.hash, action: r.action, ...(r.action === 'reword' ? { message: r.message } : {}) }))
  )
  const error = $derived.by(() => {
    const kept = steps.filter((s) => s.action !== 'drop')
    if (kept[0] && (kept[0].action === 'squash' || kept[0].action === 'fixup'))
      return tr('Der unterste (älteste) behaltene Commit kann nicht zusammengefasst werden.')
    if (rows.some((r) => r.action === 'reword' && !r.message.trim())) return tr('Umbenannte Commits brauchen eine Nachricht.')
    return null
  })
  const changed = $derived(rows.some((r, i) => r.action !== 'pick' || r.c.hash !== commits[commits.length - 1 - i].hash))
  const dropped = $derived(rows.filter((r) => r.action === 'drop').length)

  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= rows.length) return
    const [r] = rows.splice(from, 1)
    rows.splice(to, 0, r)
  }

  function onDrop(e: DragEvent, i: number) {
    e.preventDefault()
    if (dragIndex !== null) move(dragIndex, i)
    dragIndex = overIndex = null
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') onClose()
  }
</script>

<svelte:window onkeydown={onKey} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop" onmousedown={onClose}>
  <div class="modal wide" onmousedown={(e) => e.stopPropagation()}>
    <h2>{tr('Interaktiver Rebase auf „{branch}“', { branch })}</h2>
    <p class="dim hint">
      {tr('Commits ziehen zum Umsortieren (oben = neuester). „Zusammenfassen“ verbindet einen Commit mit dem darunter.')}
    </p>
    <div class="rb-list">
      {#each rows as r, i (r.c.hash)}
        <div
          class="rb-row"
          class:dragging={dragIndex === i}
          class:over={overIndex === i && dragIndex !== i}
          class:dropped={r.action === 'drop'}
          class:melded={r.action === 'squash' || r.action === 'fixup'}
          draggable="true"
          ondragstart={(e) => {
            dragIndex = i
            e.dataTransfer?.setData('text/plain', r.c.hash)
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
          }}
          ondragend={() => (dragIndex = overIndex = null)}
          ondragover={(e) => {
            e.preventDefault()
            overIndex = i
          }}
          ondrop={(e) => onDrop(e, i)}
        >
          <span class="rb-grip" title={tr('Ziehen zum Umsortieren')}>⋮⋮</span>
          <span class="mono dim">{r.c.hash.slice(0, 7)}</span>
          {#if r.action === 'reword'}
            <input class="input rb-msg" bind:value={r.message} onmousedown={(e) => e.stopPropagation()} draggable="false" />
          {:else}
            <span class="rb-subject" title={r.c.subject}>{r.c.subject}</span>
          {/if}
          <span class="rb-moves">
            <button class="iconbtn" title={tr('Nach oben')} disabled={i === 0} onclick={() => move(i, i - 1)}>↑</button>
            <button class="iconbtn" title={tr('Nach unten')} disabled={i === rows.length - 1} onclick={() => move(i, i + 1)}>↓</button>
          </span>
          <select class="btn small rb-action" bind:value={r.action} title={ACTIONS.find((a) => a.value === r.action)?.title}>
            {#each ACTIONS as a (a.value)}<option value={a.value} title={a.title}>{a.label}</option>{/each}
          </select>
        </div>
      {/each}
    </div>
    {#if error}<p class="rb-error">{error}</p>{:else if dropped > 0}<p class="dim hint">
        {tr('{p0} entfernt – mit „Rückgängig“ zurückholbar.', {
          p0: dropped === 1 ? tr('1 Commit wird') : tr('{dropped} Commits werden', { dropped })
        })}
      </p>{/if}
    <div class="row">
      <div class="spacer"></div>
      <button class="btn" onclick={onClose}>{tr('Abbrechen')}</button>
      <button class="btn primary" disabled={!!error || !changed} onclick={() => (onSubmit(steps), onClose())}>{tr('Rebase starten')}</button
      >
    </div>
  </div>
</div>
