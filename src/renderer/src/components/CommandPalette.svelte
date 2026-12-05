<script lang="ts" module>
  export interface Command {
    /** what is shown and searched */
    label: string
    /** group shown on the right (Aktion, Branch, Commit …) */
    group: string
    hint?: string
    run: () => void
  }

  /** Every query character must appear in order; earlier, word-start and adjacent matches score higher. */
  export function score(text: string, query: string): number {
    const t = text.toLowerCase()
    const q = query.toLowerCase().trim()
    if (!q) return 1
    const direct = t.indexOf(q)
    if (direct !== -1) return 1000 - direct + (direct === 0 || /\W/.test(t[direct - 1]) ? 100 : 0)
    let s = 0
    let pos = -1
    let prev = -2
    for (const ch of q) {
      if (ch === ' ') continue
      pos = t.indexOf(ch, pos + 1)
      if (pos === -1) return 0
      s += pos === prev + 1 ? 5 : 1
      if (pos === 0 || /\W/.test(t[pos - 1])) s += 3
      prev = pos
    }
    return s
  }
</script>

<script lang="ts">
  import { tr } from '../i18n.svelte'
  let { commands, onClose }: { commands: Command[]; onClose: () => void } = $props()

  const MAX = 60
  let query = $state('')
  let active = $state(0)
  let input: HTMLInputElement
  let list: HTMLDivElement

  const shown = $derived.by(() => {
    if (!query.trim()) return commands.filter((c) => c.group === tr('Aktion')).slice(0, MAX)
    return commands
      .map((c) => ({ c, s: score(c.label, query) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, MAX)
      .map((x) => x.c)
  })

  $effect(() => input.focus())
  $effect(() => {
    query
    active = 0
  })
  $effect(() => {
    list?.querySelector('.pal-item.on')?.scrollIntoView({ block: 'nearest' })
  })

  function pick(c: Command | undefined) {
    if (!c) return
    onClose()
    c.run()
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') active = Math.min(shown.length - 1, active + 1)
    else if (e.key === 'ArrowUp') active = Math.max(0, active - 1)
    else if (e.key === 'Enter') pick(shown[active])
    else if (e.key === 'Escape') onClose()
    else return
    e.preventDefault()
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="backdrop pal-backdrop" onmousedown={onClose}>
  <div class="palette" onmousedown={(e) => e.stopPropagation()}>
    <input
      bind:this={input}
      class="pal-input"
      placeholder={tr('Befehl, Branch oder Commit suchen…')}
      bind:value={query}
      onkeydown={onKey}
    />
    <div class="pal-list" bind:this={list}>
      {#each shown as c, i (c.group + c.label + i)}
        <button class="pal-item" class:on={i === active} onmousemove={() => (active = i)} onclick={() => pick(c)}>
          <span class="pal-label">{c.label}</span>
          {#if c.hint}<span class="pal-hint">{c.hint}</span>{/if}
          <span class="pal-group">{c.group}</span>
        </button>
      {:else}
        <div class="empty">{tr('Nichts gefunden')}</div>
      {/each}
    </div>
    <div class="pal-foot dim">{tr('↑↓ auswählen · Enter ausführen · Esc schließen')}</div>
  </div>
</div>
