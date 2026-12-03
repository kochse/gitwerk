<script lang="ts">
  import type { BranchInfo, RefsInfo } from '../../../shared/types'
  import { dropSource, endDrag, startDrag, type DragBranch } from '../dnd'

  interface Props {
    refs: RefsInfo
    changeCount: number
    tab: 'changes' | 'commit'
    onTab: (t: 'changes' | 'commit') => void
    onCheckout: (b: BranchInfo) => void
    onNewBranch: () => void
    onMerge: (b: BranchInfo) => void
    onDeleteBranch: (b: BranchInfo) => void
    onJump: (name: string) => void
    onStashApply: (index: number, pop: boolean) => void
    onStashDrop: (index: number) => void
    onBranchMenu: (b: BranchInfo, e: MouseEvent) => void
    onTagMenu: (tag: string, e: MouseEvent) => void
    onBranchDrop: (source: DragBranch, target: string, e: DragEvent) => void
  }
  let p: Props = $props()

  let open = $state<Record<string, boolean>>({})
  const local = $derived(p.refs.branches.filter((b) => !b.remote))
  const remote = $derived(p.refs.branches.filter((b) => b.remote))
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation()
    fn()
  }

  let dropOver = $state<string | null>(null)
  function over(e: DragEvent, name: string) {
    if (!dropSource(name)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    dropOver = name
  }
  function drop(e: DragEvent, name: string) {
    const src = dropSource(name)
    dropOver = null
    if (!src) return
    e.preventDefault()
    endDrag()
    p.onBranchDrop(src, name, e)
  }
  function dragEnd() {
    dropOver = null
    endDrag()
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<aside class="side">
  <div class="sec">Workspace</div>
  <div class="item" class:active={p.tab === 'changes'} onclick={() => p.onTab('changes')}>
    <span class="ico">◉</span>Änderungen<span class="n">{p.changeCount || ''}</span>
  </div>
  <div class="item" class:active={p.tab === 'commit'} onclick={() => p.onTab('commit')}>
    <span class="ico">≡</span>Commit-Details
  </div>

  <div class="sec">Branches <button title="Neuer Branch" onclick={p.onNewBranch}>＋</button></div>
  {#each local as b (b.name)}
    <div
      class="item"
      class:current={b.current}
      class:drop={dropOver === b.name}
      title={b.current ? 'Aktueller Branch – auf einen anderen Branch ziehen zum Mergen/Rebasen' : 'Doppelklick zum Auschecken, ziehen zum Mergen/Rebasen'}
      draggable="true"
      onclick={() => p.onJump(b.name)}
      ondblclick={() => !b.current && p.onCheckout(b)}
      oncontextmenu={(e) => p.onBranchMenu(b, e)}
      ondragstart={(e) => startDrag(e, { name: b.name, remote: false })}
      ondragend={dragEnd}
      ondragover={(e) => over(e, b.name)}
      ondragleave={() => dropOver === b.name && (dropOver = null)}
      ondrop={(e) => drop(e, b.name)}
    >
      <span class="ico">{b.current ? '●' : '○'}</span>
      <span class="label">{b.name}</span>
      {#if !b.current}
        <span class="acts">
          <button class="iconbtn" title="Auschecken" onclick={stop(() => p.onCheckout(b))}>⎇</button>
          <button class="iconbtn" title="In aktuellen Branch mergen" onclick={stop(() => p.onMerge(b))}>⤵</button>
          <button class="iconbtn" title="Löschen" onclick={stop(() => p.onDeleteBranch(b))}>✕</button>
        </span>
      {/if}
    </div>
  {/each}

  {#if p.refs.remotes.length > 0}<div class="sec">Remotes</div>{/if}
  {#each p.refs.remotes as r (r)}
    {@const list = remote.filter((b) => b.name.startsWith(r + '/'))}
    <div class="item" onclick={() => (open[r] = !open[r])}>
      <span class="ico">{open[r] ? '▾' : '▸'}</span>
      <span class="label">{r}</span>
      <span class="n">{list.length}</span>
    </div>
    {#if open[r]}
      {#each list as b (b.name)}
        <div
          class="item sub"
          title="Doppelklick: lokalen Branch auschecken"
          draggable="true"
          onclick={() => p.onJump(b.name)}
          ondblclick={() => p.onCheckout(b)}
          oncontextmenu={(e) => p.onBranchMenu(b, e)}
          ondragstart={(e) => startDrag(e, { name: b.name, remote: true })}
          ondragend={dragEnd}
        >
          <span class="ico">☁</span>
          <span class="label">{b.name.slice(r.length + 1)}</span>
        </div>
      {/each}
    {/if}
  {/each}

  {#if p.refs.tags.length > 0}<div class="sec">Tags</div>{/if}
  {#each p.refs.tags.slice(0, 50) as t (t)}
    <div class="item" onclick={() => p.onJump(t)} oncontextmenu={(e) => p.onTagMenu(t, e)}>
      <span class="ico">⌂</span><span class="label">{t}</span>
    </div>
  {/each}

  {#if p.refs.stashes.length > 0}<div class="sec">Stashes</div>{/if}
  {#each p.refs.stashes as s (s.hash)}
    <div class="item" title={s.message}>
      <span class="ico">⊟</span>
      <span class="label">{s.message.replace(/^(WIP )?[Oo]n [^:]+: /, '')}</span>
      <span class="acts">
        <button class="iconbtn" title="Anwenden und entfernen (pop)" onclick={() => p.onStashApply(s.index, true)}>↥</button>
        <button class="iconbtn" title="Anwenden (behalten)" onclick={() => p.onStashApply(s.index, false)}>⧉</button>
        <button class="iconbtn" title="Verwerfen" onclick={() => p.onStashDrop(s.index)}>✕</button>
      </span>
    </div>
  {/each}
</aside>
