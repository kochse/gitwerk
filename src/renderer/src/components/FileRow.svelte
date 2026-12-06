<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { FileChange } from '../../../shared/types'
  import { splitPath } from '../util'

  interface Props {
    f: FileChange
    on: boolean
    onclick: () => void
    oncontext?: (e: MouseEvent) => void
    /** stage checkbox: checked = staged */
    check?: { on: boolean; label: string; toggle: () => void }
    /** mouse entered/left the row; `el` is the row, to place a preview next to it */
    onhover?: (inside: boolean, el: HTMLElement) => void
    children?: Snippet
  }
  let { f, on, onclick, oncontext, check, onhover, children }: Props = $props()
  const parts = $derived(splitPath(f.path))
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class="f"
  class:on
  {onclick}
  oncontextmenu={oncontext}
  title={f.from ? `${f.from} → ${f.path}` : f.path}
  onmouseenter={(e) => onhover?.(true, e.currentTarget)}
  onmouseleave={(e) => onhover?.(false, e.currentTarget)}
>
  {#if check}
    <input
      type="checkbox"
      class="stage-check"
      checked={check.on}
      aria-label={check.label}
      title={check.label}
      onclick={(e) => {
        e.stopPropagation()
        e.preventDefault()
        check.toggle()
      }}
    />
  {/if}
  <div class="st {f.code}">{f.code === '?' ? 'A' : f.code}</div>
  <span class="name"><span>{parts.base}</span> <span class="dim">{parts.dir}</span></span>
  {#if children}<span class="acts">{@render children()}</span>{/if}
  {#if f.add !== undefined}
    <span class="delta"
      >{#if f.add}<span class="d-add">+{f.add}</span>{/if}{#if f.del}<span class="d-del">−{f.del}</span>{/if}</span
    >
  {/if}
</div>
