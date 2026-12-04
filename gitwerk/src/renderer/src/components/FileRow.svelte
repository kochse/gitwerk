<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { FileChange } from '../../../shared/types'
  import { splitPath } from '../util'

  interface Props {
    f: FileChange
    on: boolean
    onclick: () => void
    oncontext?: (e: MouseEvent) => void
    children?: Snippet
  }
  let { f, on, onclick, oncontext, children }: Props = $props()
  const parts = $derived(splitPath(f.path))
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div class="f" class:on {onclick} oncontextmenu={oncontext} title={f.from ? `${f.from} → ${f.path}` : f.path}>
  <div class="st {f.code}">{f.code === '?' ? 'A' : f.code}</div>
  <span class="name"><span>{parts.base}</span> <span class="dim">{parts.dir}</span></span>
  {#if children}<span class="acts">{@render children()}</span>{/if}
</div>
