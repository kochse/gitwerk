<script lang="ts">
  import { tr } from '../i18n.svelte'
  import type { BranchInfo, ChecksInfo, LfsInfo, PullRequest, RefsInfo, Submodule, Worktree } from '../../../shared/types'
  import { shortAge } from '../util'
  import { canDrop, drag, dragLeave, dragOver, endDrag, startDrag, takeDrop, type DragBranch, type DragSource } from '../dnd.svelte'

  interface Props {
    refs: RefsInfo
    changeCount: number
    tab: 'changes' | 'commit'
    onTab: (t: 'changes' | 'commit') => void
    onReflog: () => void
    onHistory: () => void
    historyOn: boolean
    onCompare: (e: MouseEvent) => void
    compareOn: boolean
    /** CI of HEAD (GitHub) */
    ci: ChecksInfo | null
    onCi: (url: string) => void
    onSnapshots: () => void
    onStacks: () => void
    onCheckout: (b: BranchInfo) => void
    onNewBranch: () => void
    onMerge: (b: BranchInfo) => void
    onDeleteBranch: (b: BranchInfo) => void
    onJump: (name: string) => void
    onStashApply: (index: number, pop: boolean) => void
    onStashDrop: (index: number) => void
    onStashView: (index: number) => void
    onStashMenu: (index: number, message: string, e: MouseEvent) => void
    onBranchMenu: (b: BranchInfo, e: MouseEvent) => void
    onTagMenu: (tag: string, e: MouseEvent) => void
    onBranchDrop: (source: DragSource, target: string, e: DragEvent) => void
    onManageRemotes: () => void
    onRemoteMenu: (remote: string, e: MouseEvent) => void
    worktrees: Worktree[]
    submodules: Submodule[]
    pulls: PullRequest[]
    onOpenRepo: (path: string) => void
    onAddWorktree: () => void
    onWorktreeMenu: (w: Worktree, e: MouseEvent) => void
    onWorktrees?: () => void
    onUpdateSubmodules: () => void
    onPull: (pr: PullRequest) => void
    onPullMenu: (pr: PullRequest, e: MouseEvent) => void
    lfs: LfsInfo | null
    onLfsPull: () => void
  }
  let p: Props = $props()

  let open = $state<Record<string, boolean>>({})
  const local = $derived(p.refs.branches.filter((b) => !b.remote))
  const SUB_STATE = $derived({
    ' ': tr('aktuell'),
    '-': tr('nicht initialisiert'),
    '+': tr('anderer Commit ausgecheckt'),
    U: tr('Konflikt')
  } as const)
  const base = (path: string) => path.split(/[\\/]/).pop() ?? path
  const remote = $derived(p.refs.branches.filter((b) => b.remote))
  const stop = (fn: () => void) => (e: MouseEvent) => {
    e.stopPropagation()
    fn()
  }

  function drop(e: DragEvent, name: string) {
    const src = takeDrop(e, name)
    if (src) p.onBranchDrop(src, name, e)
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<aside class="side">
  <div class="side-scroll">
    <nav class="side-nav">
      <div class="item nav" class:active={p.tab === 'changes'} onclick={() => p.onTab('changes')}>
        <span class="ico">◉</span>{tr('Änderungen')}{#if p.changeCount}<span class="n badge">{p.changeCount}</span>{/if}
      </div>
      <div class="item nav" class:active={p.tab === 'commit' && p.historyOn} onclick={p.onHistory} title={tr('Verlauf und Commit-Details')}>
        <span class="ico">≡</span>{tr('Verlauf')}
      </div>
    </nav>

    <div class="sec">{tr('Branches')} <button title={tr('Neuer Branch')} onclick={p.onNewBranch}>＋</button></div>
    {#each local as b (b.name)}
      <div
        class="item"
        class:current={b.current}
        class:droppable={canDrop(b.name)}
        class:drop={drag.over === b.name}
        class:dragging={drag.branch?.name === b.name}
        title={b.current
          ? tr('Aktueller Branch – auf einen anderen Branch ziehen zum Mergen/Rebasen')
          : tr('Doppelklick zum Auschecken, ziehen zum Mergen/Rebasen')}
        draggable="true"
        onclick={() => p.onJump(b.name)}
        ondblclick={() => !b.current && p.onCheckout(b)}
        oncontextmenu={(e) => p.onBranchMenu(b, e)}
        ondragstart={(e) => startDrag(e, { name: b.name, remote: false })}
        ondragend={endDrag}
        ondragover={(e) => dragOver(e, b.name)}
        ondragleave={() => dragLeave(b.name)}
        ondrop={(e) => drop(e, b.name)}
      >
        <span class="ico bdot" class:cur={b.current}></span>
        <span class="label">{b.name}</span>
        {#if b.ahead || b.behind}
          <span class="ab" title={tr('↑ noch nicht gepusht, ↓ neu auf dem Remote')}
            >{#if b.ahead}<b>↑{b.ahead}</b>{/if}{#if b.behind}
              ↓{b.behind}{/if}</span
          >
        {:else if !b.current && b.date}
          <span class="age" title={tr('Letzter Commit')}>{shortAge(b.date * 1000)}</span>
        {/if}
        {#if !b.current}
          <span class="acts">
            <button class="iconbtn" title={tr('Auschecken')} onclick={stop(() => p.onCheckout(b))}>⎇</button>
            <button class="iconbtn" title={tr('In aktuellen Branch mergen')} onclick={stop(() => p.onMerge(b))}>⤵</button>
            <button class="iconbtn" title={tr('Löschen')} onclick={stop(() => p.onDeleteBranch(b))}>✕</button>
          </span>
        {/if}
      </div>
    {/each}

    <div class="sec">{tr('Remotes')} <button title={tr('Remotes verwalten')} onclick={p.onManageRemotes}>＋</button></div>
    {#if p.refs.remotes.length === 0}
      <div class="item hint-item" onclick={p.onManageRemotes} title={tr('Ohne Remote gibt es kein Fetch, Pull und Push')}>
        <span class="ico">☁</span><span class="label dim">{tr('Kein Remote – hinzufügen…')}</span>
      </div>
    {/if}
    {#each p.refs.remotes as r (r)}
      {@const list = remote.filter((b) => b.name.startsWith(r + '/'))}
      <div class="item" onclick={() => (open[r] = !open[r])} oncontextmenu={(e) => p.onRemoteMenu(r, e)}>
        <span class="ico">{open[r] ? '▾' : '▸'}</span>
        <span class="label">{r}</span>
        <span class="n">{list.length === 1 ? tr('1 Branch') : tr('{n} Branches', { n: list.length })}</span>
      </div>
      {#if open[r]}
        {#each list as b (b.name)}
          <div
            class="item sub"
            title={tr('Doppelklick: lokalen Branch auschecken')}
            draggable="true"
            onclick={() => p.onJump(b.name)}
            ondblclick={() => p.onCheckout(b)}
            oncontextmenu={(e) => p.onBranchMenu(b, e)}
            ondragstart={(e) => startDrag(e, { name: b.name, remote: true })}
            ondragend={endDrag}
            class:dragging={drag.branch?.name === b.name}
          >
            <span class="ico">☁</span>
            <span class="label">{b.name.slice(r.length + 1)}</span>
          </div>
        {/each}
      {/if}
    {/each}

    {#if p.pulls.length > 0}<div class="sec">{tr('Pull Requests')}</div>{/if}
    {#each p.pulls as pr (pr.number)}
      <div
        class="item"
        title={tr('{title}\n{branch} → {base} · {author}{p0}\nKlicken: auf GitHub öffnen', {
          title: pr.title,
          branch: pr.branch,
          base: pr.base,
          author: pr.author,
          p0: pr.draft ? tr(' · Entwurf') : ''
        })}
        onclick={() => p.onPull(pr)}
        oncontextmenu={(e) => p.onPullMenu(pr, e)}
      >
        <span class="ico pr-ico" class:draft={pr.draft}>⇄</span>
        <span class="label"><span class="dim">#{pr.number}</span> {pr.title}</span>
      </div>
    {/each}

    {#if p.worktrees.length > 1}
      <div class="sec">
        {tr('Worktrees')}
        <span
          ><button title={tr('Worktree-Übersicht')} onclick={p.onWorktrees}>☰</button>
          <button title={tr('Neuer Worktree')} onclick={p.onAddWorktree}>＋</button></span
        >
      </div>
      {#each p.worktrees as w (w.path)}
        <div
          class="item"
          class:current={w.current}
          title="{w.path}{w.locked ? tr(' (gesperrt)') : ''}{w.current ? '' : '\n' + tr('Doppelklick: als Tab öffnen')}"
          ondblclick={() => !w.current && p.onOpenRepo(w.path)}
          oncontextmenu={(e) => p.onWorktreeMenu(w, e)}
        >
          <span class="ico">{w.current ? '●' : '▣'}</span>
          <span class="label">{w.branch ?? tr('detached {p0}', { p0: w.head.slice(0, 7) })} <span class="dim">{base(w.path)}</span></span>
          {#if !w.current}
            <span class="acts"
              ><button class="iconbtn" title={tr('Als Tab öffnen')} onclick={stop(() => p.onOpenRepo(w.path))}>↗</button></span
            >
          {/if}
        </div>
      {/each}
    {/if}

    {#if p.submodules.length > 0}
      <div class="sec">
        {tr('Submodule')} <button title={tr('Alle initialisieren und aktualisieren')} onclick={p.onUpdateSubmodules}>↻</button>
      </div>
      {#each p.submodules as m (m.path)}
        <div
          class="item"
          title="{m.path} · {SUB_STATE[m.state]} · {m.sha.slice(0, 7)}{m.state === '-' ? '' : '\n' + tr('Doppelklick: als Tab öffnen')}"
          ondblclick={() => m.state !== '-' && p.onOpenRepo(m.path)}
        >
          <span class="ico sub-state s{m.state === ' ' ? 'ok' : m.state === '-' ? 'off' : m.state === '+' ? 'mod' : 'cf'}">◫</span>
          <span class="label">{m.path}</span>
          {#if m.state !== '-'}
            <span class="acts"
              ><button class="iconbtn" title={tr('Als Tab öffnen')} onclick={stop(() => p.onOpenRepo(m.path))}>↗</button></span
            >
          {/if}
        </div>
      {/each}
    {/if}

    {#if p.lfs && p.lfs.patterns.length > 0}
      <div class="sec">
        {tr('Git LFS')}
        {#if p.lfs.installed}<button title={tr('LFS-Dateien vom Server laden (git lfs pull)')} onclick={p.onLfsPull}>↓</button>{/if}
      </div>
      {#if !p.lfs.installed}
        <div class="item lfs-warn" title={tr('Dieses Repository nutzt Git LFS. Installiere git-lfs, sonst siehst du nur Zeigerdateien.')}>
          <span class="ico">⚠</span><span class="label">{tr('git-lfs nicht installiert')}</span>
        </div>
      {:else}
        <div class="item" title={tr('Dateien, die im LFS-Speicher liegen')}>
          <span class="ico">⛁</span><span class="label">{p.lfs.files} {p.lfs.files === 1 ? tr('Datei') : tr('Dateien')}</span>
        </div>
      {/if}
      {#each p.lfs.patterns as pat (pat)}
        <div class="item sub" title={tr('In .gitattributes mit LFS verfolgt')}>
          <span class="ico">·</span><span class="label mono">{pat}</span>
        </div>
      {/each}
    {/if}

    {#if p.refs.tags.length > 0}<div class="sec">{tr('Tags')}</div>{/if}
    {#each p.refs.tags.slice(0, 50) as t (t)}
      <div class="item" onclick={() => p.onJump(t)} oncontextmenu={(e) => p.onTagMenu(t, e)}>
        <span class="ico">⌂</span><span class="label">{t}</span>
      </div>
    {/each}

    {#if p.refs.stashes.length > 0}<div class="sec">{tr('Stashes')}</div>{/if}
    {#each p.refs.stashes as s (s.hash)}
      <div
        class="item"
        title="{s.message}\nKlicken: Vorschau öffnen"
        onclick={() => p.onStashView(s.index)}
        oncontextmenu={(e) => p.onStashMenu(s.index, s.message, e)}
      >
        <span class="ico">⊟</span>
        <span class="label">{s.message.replace(/^(WIP )?[Oo]n [^:]+: /, '')}</span>
        {#if s.date}<span class="age">{shortAge(s.date * 1000)}</span>{/if}
        <span class="acts">
          <button class="iconbtn" title={tr('Anwenden und entfernen (pop)')} onclick={stop(() => p.onStashApply(s.index, true))}>↥</button>
          <button class="iconbtn" title={tr('Anwenden (behalten)')} onclick={stop(() => p.onStashApply(s.index, false))}>⧉</button>
          <button class="iconbtn" title={tr('Verwerfen')} onclick={stop(() => p.onStashDrop(s.index))}>✕</button>
        </span>
      </div>
    {/each}
  </div>
  {#if p.ci}
    {@const ci = p.ci}
    <button class="ci-card ci-{ci.state}" onclick={() => p.onCi(ci.url)} title={tr('Checks auf GitHub öffnen')}>
      <span class="ci-ring">{ci.state === 'success' ? '✓' : ci.state === 'failure' ? '✕' : '●'}</span>
      <span class="ci-text">
        <b>{ci.state === 'success' ? tr('CI bestanden') : ci.state === 'failure' ? tr('CI fehlgeschlagen') : tr('CI läuft')}</b>
        <small
          >{ci.state === 'failure'
            ? tr('{failed} von {total} Checks fehlgeschlagen', { failed: ci.failed, total: ci.total })
            : ci.state === 'pending'
              ? tr('{pending} von {total} Checks laufen', { pending: ci.pending, total: ci.total })
              : ci.total === 1
                ? tr('1 Check')
                : tr('{n} Checks', { n: ci.total })}</small
        >
        {#if ci.local}<small class="ci-local ci-{ci.local.state}" title={ci.local.description}
            >{tr('Lokal: {state}', { state: ci.local.state === 'success' ? '✓' : ci.local.state === 'pending' ? '●' : '✕' })}
            {ci.local.description}</small
          >{/if}
      </span>
    </button>
  {/if}
</aside>
