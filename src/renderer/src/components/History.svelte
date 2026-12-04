<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'
  import type { BisectInfo, Commit } from '../../../shared/types'
  import { layoutGraph, LANE_COLORS, type Segment } from '../graph'
  import { matchesCommit, relTime } from '../util'
  import { canDrop, drag, dragLeave, dragOver, endDrag, startCommitDrag, startDrag, takeDrop, type DragBranch, type DragSource } from '../dnd.svelte'

  interface Props {
    commits: Commit[]
    filter: string
    selected: string | null
    /** Scroll target; `n` makes repeated jumps to the same commit work; `nearest` only scrolls if it is out of view. */
    scrollTo: { hash: string; n: number; nearest?: boolean } | null
    onSelect: (hash: string, e?: MouseEvent) => void
    localBranches: Set<string>
    remoteBranches: Set<string>
    onContext: (c: Commit, e: MouseEvent) => void
    onBranchDrop: (source: DragSource, target: string, e: DragEvent) => void
    /** further selected commits (⌘/Strg-click, Shift-click) */
    multi?: Set<string>
    /** search results without graph (code search) */
    flat?: boolean
    /** a running bisect: which commits are still in question, and the marks */
    bisect?: BisectInfo | null
    /** signature check per commit (git log %G?) */
    signatures?: Record<string, string>
    /** the rows in view changed (to load signatures for them) */
    onVisible?: (hashes: string[]) => void
  }
  let { commits, filter, selected, scrollTo, onSelect, localBranches, remoteBranches, onContext, onBranchDrop, multi, flat = false, bisect = null, signatures = {}, onVisible }: Props = $props()

  const SIG: Record<string, { icon: string; cls: string; title: string }> = $derived({
    G: { icon: '✓', cls: 'good', title: tr('Gültige Signatur') },
    U: { icon: '✓', cls: 'unknown', title: tr('Gültige Signatur, Schlüssel nicht als vertrauenswürdig markiert') },
    X: { icon: '✓', cls: 'unknown', title: tr('Gültige Signatur, aber abgelaufen') },
    Y: { icon: '✓', cls: 'unknown', title: tr('Gültige Signatur, Schlüssel abgelaufen') },
    R: { icon: '✕', cls: 'bad', title: tr('Signatur mit widerrufenem Schlüssel') },
    B: { icon: '✕', cls: 'bad', title: tr('Ungültige Signatur') },
    E: { icon: '?', cls: 'unknown', title: tr('Signiert, aber nicht prüfbar (Schlüssel fehlt)') },
  })
  const cand = $derived(bisect && bisect.good.length && bisect.bad ? new Set(bisect.candidates) : null)
  const goodSet = $derived(new Set(bisect?.good ?? []))
  const skipSet = $derived(new Set(bisect?.skipped ?? []))
  function bisectMark(hash: string): { cls: string; text: string } | null {
    if (!bisect) return null
    if (bisect.found === hash) return { cls: 'found', text: tr('erster schlechter') }
    if (bisect.bad === hash) return { cls: 'bad', text: tr('schlecht') }
    if (goodSet.has(hash)) return { cls: 'good', text: tr('gut') }
    if (skipSet.has(hash)) return { cls: 'skip', text: tr('übersprungen') }
    return null
  }

  const ROW = 28
  const LANE_W = 14
  const PAD = 12
  const OVERSCAN = 15

  const graph = $derived(layoutGraph(commits))
  const q = $derived(filter.trim().toLowerCase())
  const rows = $derived.by(() => {
    const all = commits.map((c, i) => ({ c, g: graph.rows[i] }))
    if (!q || flat) return all
    return all.filter(({ c }) => matchesCommit(c, q))
  })
  const showGraph = $derived(!q && !flat)
  const gw = $derived(showGraph ? Math.max(56, Math.min(PAD * 2 + (graph.width - 1) * LANE_W, 220)) : 0)

  // Only the rows in view (plus a margin) are rendered.
  let scroller: HTMLDivElement
  let scrollTop = $state(0)
  let height = $state(600)
  const start = $derived(Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN))
  const end = $derived(Math.min(rows.length, Math.ceil((scrollTop + height) / ROW) + OVERSCAN))
  const visible = $derived(rows.slice(start, end).map((r, i) => ({ ...r, index: start + i })))

  $effect(() => {
    const list = visible.map((r) => r.c.hash)
    if (!onVisible || list.length === 0) return
    const t = setTimeout(() => onVisible(list), 150)
    return () => clearTimeout(t)
  })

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
    if (r === 'HEAD') return { cls: 'HEAD', text: tr('HEAD') }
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
  <div style="padding-left: 10px">{showGraph ? tr('Graph') : ''}</div>
  <div>{tr('Nachricht')}</div>
  <div>{tr('Autor')}</div>
  <div>{tr('Datum')}</div>
  <div>{tr('SHA')}</div>
</div>
<div class="scroller" bind:this={scroller} bind:clientHeight={height} onscroll={() => (scrollTop = scroller.scrollTop)}>
  {#if rows.length === 0}
    <div class="empty">{q || flat ? tr('Keine Treffer') : tr('Noch keine Commits')}</div>
  {/if}
  <div style="height: {rows.length * ROW}px; position: relative">
    {#each visible as { c, g, index } (c.hash)}
      {@const bm = bisectMark(c.hash)}
      {@const sig = SIG[signatures[c.hash] ?? '']}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="crow" class:sel={c.hash === selected || multi?.has(c.hash)} class:multi={multi?.has(c.hash)} class:out={cand && !cand.has(c.hash) && !bm}
        class:dragging={drag.commit?.hash === c.hash} style:top="{index * ROW}px" style:--gw="{gw}px" onclick={(e) => onSelect(c.hash, e)}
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
                title={tr('Auf einen anderen Branch ziehen zum Mergen oder Rebasen')}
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
          {#if bm}<span class="ref bisect {bm.cls}">{bm.text}</span>{/if}
          {c.subject}
        </div>
        <div class="dim" title={c.email}>{c.author}</div>
        <div class="dim" title={new Date(c.date).toLocaleString('de-DE')}>{relTime(c.date)}</div>
        <div class="mono dim">{c.hash.slice(0, 7)}{#if sig}<span class="sig {sig.cls}" title={sig.title}>{sig.icon}</span>{/if}</div>
      </div>
    {/each}
  </div>
</div>
