<script lang="ts">
  import { tr } from '../i18n.svelte'
  import { untrack } from 'svelte'
  import type { BisectInfo, Commit } from '../../../shared/types'
  import { headChain, layoutGraph, LANE_COLORS, type GraphRow, type Segment } from '../graph'
  import { dayKey, dayLabel, fullDate, initials, matchesCommit, personColor, relTime } from '../util'
  import { prefs } from '../prefs.svelte'
  import {
    canDrop,
    drag,
    dragLeave,
    dragOver,
    endDrag,
    startCommitDrag,
    startDrag,
    takeDrop,
    type DragBranch,
    type DragSource
  } from '../dnd.svelte'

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
    onCheckoutBranch?: (branch: DragBranch) => void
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
    /** uncommitted changes: shown as a dashed node above HEAD */
    working?: { staged: number; changed: number } | null
    workingOn?: boolean
    onWorking?: () => void
    /** commits that are new since the last look (lightly highlighted) */
    fresh?: Set<string>
  }
  let {
    commits,
    filter,
    selected,
    scrollTo,
    onSelect,
    localBranches,
    remoteBranches,
    onContext,
    onBranchDrop,
    onCheckoutBranch,
    multi,
    flat = false,
    bisect = null,
    signatures = {},
    onVisible,
    working = null,
    workingOn = false,
    onWorking,
    fresh
  }: Props = $props()

  /** hash of the virtual "local changes" row */
  const WC = '~working'

  const SIG: Record<string, { icon: string; cls: string; title: string }> = $derived({
    G: { icon: '✓', cls: 'good', title: tr('Gültige Signatur') },
    U: { icon: '✓', cls: 'unknown', title: tr('Gültige Signatur, Schlüssel nicht als vertrauenswürdig markiert') },
    X: { icon: '✓', cls: 'unknown', title: tr('Gültige Signatur, aber abgelaufen') },
    Y: { icon: '✓', cls: 'unknown', title: tr('Gültige Signatur, Schlüssel abgelaufen') },
    R: { icon: '✕', cls: 'bad', title: tr('Signatur mit widerrufenem Schlüssel') },
    B: { icon: '✕', cls: 'bad', title: tr('Ungültige Signatur') },
    E: { icon: '?', cls: 'unknown', title: tr('Signiert, aber nicht prüfbar (Schlüssel fehlt)') }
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

  const ROW = $derived(prefs.density === 'compact' ? 24 : 32)
  const DAY = 26
  const LANE_W = 16
  const PAD = 12
  const OVERSCAN = 400 // px above and below the view

  const q = $derived(filter.trim().toLowerCase())
  const headIdx = $derived(commits.findIndex((c) => c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> '))))
  /** the list with the "local changes" row on top (its parent is HEAD) */
  const list = $derived(
    working && !q && !flat && headIdx !== -1
      ? [
          { hash: WC, parents: [commits[headIdx].hash], refs: [], author: '', email: '', date: Date.now(), subject: '' } as Commit,
          ...commits
        ]
      : commits
  )
  const hasWc = $derived(list !== commits)
  const chain = $derived.by(() => {
    const c = headChain(list)
    if (hasWc) c.add(WC)
    return c
  })
  const graph = $derived(layoutGraph(list, chain))
  /** rows above HEAD (and HEAD's upper half): the HEAD line there leads to the local changes and is dashed */
  const aboveHead = $derived(new Set(hasWc ? list.slice(0, headIdx + 1).map((c) => c.hash) : []))
  const headHash = $derived(headIdx !== -1 ? commits[headIdx].hash : null)
  const dashed = (hash: string, s: { head?: boolean; y1: number }) => !!s.head && aboveHead.has(hash) && (hash !== headHash || s.y1 === 0)
  const rows = $derived.by(() => {
    const all = list.map((c, i) => ({ c, g: graph.rows[i] }))
    if (!q || flat) return all
    return all.filter(({ c }) => matchesCommit(c, q))
  })
  const showGraph = $derived(!q && !flat)
  const gw = $derived(showGraph ? Math.max(56, Math.min(PAD * 2 + (graph.width - 1) * LANE_W, 240)) : 0)

  type Lane = { x: number; color: number; head: boolean; dashed: boolean }
  type Item =
    | { kind: 'commit'; c: Commit; g: GraphRow; top: number; h: number }
    | { kind: 'day'; key: number; label: string; top: number; h: number; lanes: Lane[] }

  /** Commits with a separator row wherever the day changes (lines of the graph run through it). */
  const items = $derived.by(() => {
    const out: Item[] = []
    let top = 0
    let day = -1
    for (const r of rows) {
      // the same day can come back later (topological order), so separators are keyed by position too
      const k = dayKey(r.c.date)
      if (k !== day) {
        day = k
        const lanes = showGraph
          ? r.g.segments.filter((s) => s.y1 === 0).map((s) => ({ x: s.x1, color: s.color, head: !!s.head, dashed: dashed(r.c.hash, s) }))
          : []
        out.push({ kind: 'day', key: k, label: dayLabel(r.c.date), top, h: DAY, lanes })
        top += DAY
      }
      out.push({ kind: 'commit', c: r.c, g: r.g, top, h: ROW })
      top += ROW
    }
    return out
  })
  const total = $derived(items.length ? items[items.length - 1].top + items[items.length - 1].h : 0)

  // Only the rows in view (plus a margin) are rendered.
  let scroller: HTMLDivElement
  let scrollTop = $state(0)
  let height = $state(600)
  /** index of the first item that ends below y */
  function firstBelow(y: number): number {
    let lo = 0
    let hi = items.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (items[mid].top + items[mid].h <= y) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const visible = $derived.by(() => {
    const out: Item[] = []
    for (let i = firstBelow(scrollTop - OVERSCAN); i < items.length && items[i].top < scrollTop + height + OVERSCAN; i++) out.push(items[i])
    return out
  })

  $effect(() => {
    const hashes = visible.flatMap((r) => (r.kind === 'commit' && r.c.hash !== WC ? [r.c.hash] : []))
    if (!onVisible || hashes.length === 0) return
    const t = setTimeout(() => onVisible(hashes), 150)
    return () => clearTimeout(t)
  })

  $effect(() => {
    if (!scrollTo) return
    const { hash: target, nearest } = scrollTo
    untrack(() => {
      const it = items.find((r) => r.kind === 'commit' && r.c.hash === target)
      if (!it) return
      const top = it.top
      if (!nearest) scroller.scrollTop = Math.max(0, top - height / 2 + ROW / 2)
      else if (top < scroller.scrollTop) scroller.scrollTop = top
      else if (top + ROW > scroller.scrollTop + height) scroller.scrollTop = top + ROW - height
    })
  })

  const lx = (lane: number) => PAD + lane * LANE_W
  const ly = (y: 0 | 1 | 2) => (y === 0 ? 0 : y === 1 ? ROW / 2 : ROW)
  const lineW = (head?: boolean) => (head ? 3 : 2)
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

<div class="scroller" bind:this={scroller} bind:clientHeight={height} onscroll={() => (scrollTop = scroller.scrollTop)}>
  {#if rows.length === 0}
    <div class="empty empty-state">
      {#if q || flat}
        <div class="es-title">{tr('Keine Treffer')}</div>
        <div class="dim">
          {tr('Gesucht wird in Nachricht, Autor, Branches, Tags und SHA. Für Text im Code die Suchart „Code (-S)“ wählen.')}
        </div>
      {:else}
        <div class="es-title">{tr('Noch keine Commits')}</div>
        <div class="dim">{tr('Stage rechts Dateien und erstelle den ersten Commit.')}</div>
      {/if}
    </div>
  {/if}
  <div style="height: {total}px; position: relative">
    {#each visible as it (it.kind === 'commit' ? it.c.hash : `d${it.key}@${it.top}`)}
      {#if it.kind === 'day'}
        <div class="dayrow" style:top="{it.top}px" style:height="{it.h}px" style:--gw="{gw}px">
          {#if showGraph}
            <svg width={gw} height={it.h} class="day-lanes">
              {#each it.lanes as l, i (i)}
                <line
                  x1={lx(l.x)}
                  x2={lx(l.x)}
                  y1="0"
                  y2={it.h}
                  style:stroke={LANE_COLORS[l.color]}
                  stroke-width={lineW(l.head)}
                  class:dimline={!l.head && chain.size > 0}
                  class:dashed={l.dashed}
                />
              {/each}
            </svg>
          {/if}
          <span class="day-label">{it.label}</span>
        </div>
      {:else if it.c.hash === WC}
        {@const g = it.g}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          class="crow wcrow"
          class:sel={workingOn}
          role="button"
          tabindex="-1"
          style:top="{it.top}px"
          style:height="{it.h}px"
          style:--gw="{gw}px"
          onclick={onWorking}
          title={tr('Lokale Änderungen anzeigen')}
        >
          <div>
            <svg width={gw} height={ROW}>
              {#each g.segments as s, i (i)}
                <path d={path(s)} style:stroke={LANE_COLORS[s.color]} stroke-width={lineW(s.head)} fill="none" class="dashed" />
              {/each}
              <circle cx={lx(g.lane)} cy={ROW / 2} r="5.5" class="node-wc" style:stroke={LANE_COLORS[g.color]} />
            </svg>
          </div>
          <div class="wc-text">
            <span class="wc-title">{tr('Lokale Änderungen')}</span>
            <span class="wc-meta">
              {#if working!.staged}<b>{tr('{n} gestaged', { n: working!.staged })}</b
                >{/if}{#if working!.staged && working!.changed}{' · '}{/if}{#if working!.changed}{tr('{n} geändert', {
                  n: working!.changed
                })}{/if}
            </span>
          </div>
          <div></div>
          <div class="dim">{tr('jetzt')}</div>
          <div></div>
        </div>
      {:else}
        {@const c = it.c}
        {@const g = it.g}
        {@const bm = bisectMark(c.hash)}
        {@const sig = SIG[signatures[c.hash] ?? '']}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <div
          class="crow"
          class:sel={c.hash === selected || multi?.has(c.hash)}
          class:multi={multi?.has(c.hash)}
          class:fresh={fresh?.has(c.hash)}
          class:out={cand && !cand.has(c.hash) && !bm}
          class:dragging={drag.commit?.hash === c.hash}
          class:onhead={showGraph && g.head}
          class:offhead={showGraph && !g.head && chain.size > 0}
          style:top="{it.top}px"
          style:height="{it.h}px"
          style:--gw="{gw}px"
          onclick={(e) => onSelect(c.hash, e)}
          oncontextmenu={(e) => onContext(c, e)}
          draggable="true"
          ondragstart={(e) => startCommitDrag(e, { hash: c.hash, subject: c.subject })}
          ondragend={endDrag}
        >
          <div>
            {#if showGraph}
              <svg width={gw} height={ROW}>
                {#each g.segments as s, i (i)}
                  <path
                    d={path(s)}
                    style:stroke={LANE_COLORS[s.color]}
                    stroke-width={lineW(s.head)}
                    fill="none"
                    stroke-linecap="round"
                    class:dimline={!s.head && chain.size > 0}
                    class:dashed={dashed(c.hash, s)}
                  />
                {/each}
                {#if g.merge}
                  <circle
                    cx={lx(g.lane)}
                    cy={ROW / 2}
                    r={g.head ? 5 : 4.5}
                    style:fill="var(--bg)"
                    style:stroke={LANE_COLORS[g.color]}
                    stroke-width="2"
                  />
                {:else}
                  <circle cx={lx(g.lane)} cy={ROW / 2} r={g.head ? 5.5 : 4.5} style:fill={LANE_COLORS[g.color]} class:node-head={g.head} />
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
                  title={l.cls.includes('current')
                    ? tr('Aktueller Branch – auf einen anderen Branch ziehen zum Mergen/Rebasen')
                    : tr('Doppelklick zum Auschecken, ziehen zum Mergen/Rebasen')}
                  ondblclick={(e) => {
                    e.stopPropagation()
                    if (!l.cls.includes('current')) onCheckoutBranch?.(b)
                  }}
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
          <div class="dim author" title={c.email}>
            <span class="avatar" style:background={LANE_COLORS[personColor(c.email || c.author)]}>{initials(c.author)}</span>{c.author}
          </div>
          <div class="dim" title={fullDate(c.date)}>{relTime(c.date)}</div>
          <div class="mono dim">
            {c.hash.slice(0, 7)}{#if sig}<span class="sig {sig.cls}" title={sig.title}>{sig.icon}</span>{/if}
          </div>
        </div>
      {/if}
    {/each}
  </div>
</div>
