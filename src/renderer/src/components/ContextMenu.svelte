<script lang="ts" module>
  export type MenuItem = { label: string; action: () => void; danger?: boolean; disabled?: boolean } | { sep: true } | { heading: string }
  export interface MenuSpec {
    x: number
    y: number
    items: MenuItem[]
  }
</script>

<script lang="ts">
  import { untrack } from 'svelte'

  let { spec, onClose }: { spec: MenuSpec; onClose: () => void } = $props()

  let el: HTMLDivElement
  let pos = $state(untrack(() => ({ x: spec.x, y: spec.y })))

  // keep the menu inside the window
  $effect(() => {
    const r = el.getBoundingClientRect()
    const x = Math.max(4, Math.min(spec.x, window.innerWidth - r.width - 4))
    const y = spec.y + r.height > window.innerHeight - 4 ? Math.max(4, spec.y - r.height) : spec.y
    pos = { x, y }
  })

  $effect(() => {
    const down = (e: MouseEvent) => {
      if (!el.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', down, true)
    window.addEventListener('keydown', key)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onClose)
    window.addEventListener('wheel', onClose, { passive: true })
    return () => {
      window.removeEventListener('mousedown', down, true)
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onClose)
      window.removeEventListener('wheel', onClose)
    }
  })

  function pick(action: () => void) {
    onClose()
    action()
  }
</script>

<div class="ctx" role="menu" bind:this={el} style:left="{pos.x}px" style:top="{pos.y}px">
  {#each spec.items as it, i (i)}
    {#if 'sep' in it}
      <div class="ctx-sep"></div>
    {:else if 'heading' in it}
      <div class="ctx-head">{it.heading}</div>
    {:else}
      <button class="ctx-item" class:danger={it.danger} disabled={it.disabled} role="menuitem" onclick={() => pick(it.action)}
        >{it.label}</button
      >
    {/if}
  {/each}
</div>
