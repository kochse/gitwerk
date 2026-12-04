<script lang="ts">
  import { untrack } from 'svelte'
  import type { BisectState, Commit } from '../../../shared/types'
  import { layoutGraph, LANE_COLORS, type Segment } from '../graph'
  import { matchesCommit, relTime } from '../util'
  import { canDrop, drag, dragLeave, dragOver, endDrag, startCommitDrag, startDrag, takeDrop, type DragBranch, type DragSource } from '../dnd.svelte'

  interface Props {
    commits: Commit[]
    filter: string
    /** True when commits are already filtered on the git side (code/regex search). */
    serverFiltered?: boolean
    bisect?: BisectState | null
    selected: string | null
    /** Scroll target; `n` makes repeated jumps to the same commit work; `nearest` only scrolls if it is out of view. */
    scrollTo: { hash: string; n: number; nearest?: boolean } | null
    onSelect: (hash: string) => void
    localBranches: Set<string>
    remoteBranches: Set<string>
    onContext: (c: Commit, e: MouseEvent) => void
    onBranchDrop: (source: DragSource, target: string, e: DragEvent) => void
  }
  let { commits, filter, serverFiltered = false, bisect = null, selected, scrollTo, onSelect, localBranches, remoteBranches, onContext, onBranchDrop }: Props = $props()

  const ROW = 28
  const LANE_W = 14
  const PAD = 12
  const OVERSCAN = 15

  const graph = $derived(layoutGraph(commits))
  const q = $derived(filter.trim().toLowerCase())
  const rows = $derived.by(() => {
    const all = commits.map((c, i) => ({ c, g: graph.rows[i] }))
    if (!q || serverFiltered) return all
    return all.filter(({ c }) => matchesCommit(c, q))
  })
  const showGraph = $derived(!q && !serverFiltered)
  const gw = $derived(showGraph ? Math.max(56, Math.min(PAD * 2 + (graph.width - 1) * LANE_W, 220)) : 0)

  const badSet = $derived(new Set(bisect?.bad ?? []))
  const goodSet = $derived(new Set(bisect?.good ?? []))
  const skipSet = $derived(new Set(bisect?.skipped ?? []))

  // Only the rows in view (plus a margin) are rendered.
  let scroller: HTMLDivElement
  let scrollTop = $state(0)
  let height = $state(600)
  const start = $derived(Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN))
  const end = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN))
  const visible = $derived(rows.slice(start, end).map((r, i) => ({ ...r, index: start + i })))

  $effect(() => {
    if (!scrollTo) return
    const { hash: target, nearest } = scrollTo
    untrack(() => {
      const i = rows.findIndex((r) => r.c.hash === target)
      if (i < 0) return
      const top = i * ROW
      if (!nearest) scroller.scrollTop = Math.max(0, top - height / 2 + ROW / 2)
      else if (top < scroller.scrollTop) scroller.scrollTop = top
      else if (top + ROW > scroller.scrollTop + height) scroller.scrollTop = top + ROW - height
    })
  })

  const lx = (lane: number) => PAD + lane * LANE_W
  const ly = (y: 0 | 1 | 2) => (y === 0 ? 0 : y === 1 ? ROW / 2 : ROW)
  function path(s: Segment): string {
    const x1 = lx(s.x1)
    const x2 = lx(s.x2)
    const y1 = ly(s.y1)
    const y2 = ly(s.y2)
    if (x1 === x2) return `M${x1} ${y1}L${x2} ${y2}`
    const mid = (y1 + y2) / 2
    return `M${x1} ${y1}C${x1} ${mid + 4},${x2} ${mid - 4},${x2} ${y2}`
  }

  function refLabel(r: string): { cls: string; text: string; branch?: DragBranch } {
    if (r.startsWith('HEAD -> ')) return { cls: 'head current', text: r.slice(8), branch: { name: r.slice(8), remote: false } }
    if (r === 'HEAD') return { cls: 'HEAD', text: 'HEAD' }
    if (r.startsWith('tag: ')) return { cls: 'tag', text: r.slice(5) }
    if (localBranches.has(r)) return { cls: 'head', text: r, branch: { name: r, remote: false } }
    if (remoteBranches.has(r)) return { cls: 'remote', text: r, branch: { name: r, remote: true } }
    return { cls: r.includes('/') ? 'remote' : 'head', text: r }
  }

  function drop(e: DragEvent, name: string) {
    const src = takeDrop(e, name)
    if (src) onBranchDrop(src, name, e)
  }
</script>

<div class="thead" style:--gw="{gw}px">
  <div style="padding-left: 10px">{showGraph ? 'Graph' : ''}</div>
  <div>Nachricht</div>
  <div>Autor</div>
  <div>Datum</div>
  <div>SHA</div>
</div>
<div class="scroller" bind:this={scroller} bind:clientHeight={height} onscroll={() => (scrollTop = scroller.scrollTop)}>
  {#if rows.length === 0}
    <div class="empty">{q || serverFiltered ? 'Keine Treffer' : 'Noch keine Commits'}</div>
  {/if}
  <div style="height: {rows.length * ROW}px; position: relative">
    {#each visible as { c, g, index } (c.hash)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="crow" class:sel={c.hash === selected} class:bisect-cur={bisect?.current === c.hash} class:dragging={drag.commit?.hash === c.hash} style:top="{index * ROW}px" style:--gw="{gw}px" onclick={() => onSelect(c.hash)}
        oncontextmenu={(e) => onContext(c, e)}
        draggable="true"
        ondragstart={(e) => startCommitDrag(e, { hash: c.hash, subject: c.subject })}
        ondragend={endDrag}
      >
        <div>
          {#if showGraph}
            <svg width={gw} height={ROW}>
              {#each g.segments as s, i (i)}
                <path d={path(s)} style:stroke={LANE_COLORS[s.color]} stroke-width="2" fill="none" />
              {/each}
              {#if g.merge}
                <circle cx={lx(g.lane)} cy={ROW / 2} r="4.5" style:fill="var(--bg)" style:stroke={LANE_COLORS[g.color]} stroke-width="2" />
              {:else}
                <circle cx={lx(g.lane)} cy={ROW / 2} r="4.5" style:fill={LANE_COLORS[g.color]} />
              {/if}
            </svg>
          {/if}
        </div>
        <div title={c.subject}>
          {#if badSet.has(c.hash)}<span class="ref bisect-bad">bad</span>{/if}
          {#if goodSet.has(c.hash)}<span class="ref bisect-good">good</span>{/if}
          {#if skipSet.has(c.hash)}<span class="ref bisect-skip">skip</span>{/if}
          {#each c.refs as r (r)}
            {@const l = refLabel(r)}
            {#if l.branch}
              {@const b = l.branch}
              <span
                class="ref {l.cls}"
                class:droppable={!b.remote && canDrop(b.name)}
                class:drop={!b.remote && drag.over === b.name}
                class:dragging={drag.branch?.name === b.name}
                role="listitem"
                draggable="true"
                title="Auf einen anderen Branch ziehen zum Mergen oder Rebasen"
                ondragstart={(e) => startDrag(e, b)}
                ondragend={endDrag}
                ondragover={(e) => !b.remote && dragOver(e, b.name)}
                ondragleave={() => dragLeave(b.name)}
                ondrop={(e) => !b.remote && drop(e, b.name)}>{l.text}</span
              >
            {:else}
              <span class="ref {l.cls}">{l.text}</span>
            {/if}
          {/each}
          {c.subject}
        </div>
        <div class="dim" title={c.email}>{c.author}</div>
        <div class="dim" title={new Date(c.date).toLocaleString('de-DE')}>{relTime(c.date)}</div>
        <div class="mono dim">{c.hash.slice(0, 7)}</div>
      </div>
    {/each}
  </div>
</div>
