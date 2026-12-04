<script lang="ts">
  import type { BranchInfo, LfsInfo, PullRequest, RefsInfo, Submodule, Worktree } from '../../../shared/types'
  import { canDrop, drag, dragLeave, dragOver, endDrag, startDrag, takeDrop, type DragBranch, type DragSource } from '../dnd.svelte'

  interface Props {
    refs: RefsInfo
    changeCount: number
    tab: 'changes' | 'commit'
    onTab: (t: 'changes' | 'commit') => void
    onReflog: () => void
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
    onUpdateSubmodules: () => void
    onPull: (pr: PullRequest) => void
    onPullMenu: (pr: PullRequest, e: MouseEvent) => void
    lfs: LfsInfo | null
    onLfsPull: () => void
  }
  let p: Props = $props()

  let open = $state<Record<string, boolean>>({})
  const local = $derived(p.refs.branches.filter((b) => !b.remote))
  const SUB_STATE = { ' ': 'aktuell', '-': 'nicht initialisiert', '+': 'anderer Commit ausgecheckt', U: 'Konflikt' } as const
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
  <div class="sec">Workspace</div>
  <div class="item" class:active={p.tab === 'changes'} onclick={() => p.onTab('changes')}>
    <span class="ico">◉</span>Änderungen<span class="n">{p.changeCount || ''}</span>
  </div>
  <div class="item" class:active={p.tab === 'commit'} onclick={() => p.onTab('commit')}>
    <span class="ico">≡</span>Commit-Details
  </div>
  <div class="item" onclick={p.onReflog} title="Reflog: verlorene Commits und gelöschte Branches zurückholen">
    <span class="ico">⟲</span>Zeitmaschine
  </div>

  <div class="sec">Branches <button title="Neuer Branch" onclick={p.onNewBranch}>＋</button></div>
  {#each local as b (b.name)}
    <div
      class="item"
      class:current={b.current}
      class:droppable={canDrop(b.name)}
      class:drop={drag.over === b.name}
      class:dragging={drag.branch?.name === b.name}
      title={b.current ? 'Aktueller Branch – auf einen anderen Branch ziehen zum Mergen/Rebasen' : 'Doppelklick zum Auschecken, ziehen zum Mergen/Rebasen'}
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

  <div class="sec">Remotes <button title="Remotes verwalten" onclick={p.onManageRemotes}>＋</button></div>
  {#each p.refs.remotes as r (r)}
    {@const list = remote.filter((b) => b.name.startsWith(r + '/'))}
    <div class="item" onclick={() => (open[r] = !open[r])} oncontextmenu={(e) => p.onRemoteMenu(r, e)}>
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
          ondragend={endDrag}
          class:dragging={drag.branch?.name === b.name}
        >
          <span class="ico">☁</span>
          <span class="label">{b.name.slice(r.length + 1)}</span>
        </div>
      {/each}
    {/if}
  {/each}

  {#if p.pulls.length > 0}<div class="sec">Pull Requests</div>{/if}
  {#each p.pulls as pr (pr.number)}
    <div class="item" title="{pr.title}\n{pr.branch} → {pr.base} · {pr.author}{pr.draft ? ' · Entwurf' : ''}\nKlicken: auf GitHub öffnen" onclick={() => p.onPull(pr)} oncontextmenu={(e) => p.onPullMenu(pr, e)}>
      <span class="ico pr-ico" class:draft={pr.draft}>⇄</span>
      <span class="label"><span class="dim">#{pr.number}</span> {pr.title}</span>
    </div>
  {/each}

  {#if p.worktrees.length > 1}
    <div class="sec">Worktrees <button title="Neuer Worktree" onclick={p.onAddWorktree}>＋</button></div>
    {#each p.worktrees as w (w.path)}
      <div class="item" class:current={w.current} title="{w.path}{w.locked ? ' (gesperrt)' : ''}{w.current ? '' : '\nDoppelklick: als Tab öffnen'}"
        ondblclick={() => !w.current && p.onOpenRepo(w.path)} oncontextmenu={(e) => p.onWorktreeMenu(w, e)}>
        <span class="ico">{w.current ? '●' : '▣'}</span>
        <span class="label">{w.branch ?? `detached ${w.head.slice(0, 7)}`} <span class="dim">{base(w.path)}</span></span>
        {#if !w.current}
          <span class="acts"><button class="iconbtn" title="Als Tab öffnen" onclick={stop(() => p.onOpenRepo(w.path))}>↗</button></span>
        {/if}
      </div>
    {/each}
  {/if}

  {#if p.submodules.length > 0}
    <div class="sec">Submodule <button title="Alle initialisieren und aktualisieren" onclick={p.onUpdateSubmodules}>↻</button></div>
    {#each p.submodules as m (m.path)}
      <div class="item" title="{m.path} · {SUB_STATE[m.state]} · {m.sha.slice(0, 7)}{m.state === '-' ? '' : '\nDoppelklick: als Tab öffnen'}"
        ondblclick={() => m.state !== '-' && p.onOpenRepo(m.path)}>
        <span class="ico sub-state s{m.state === ' ' ? 'ok' : m.state === '-' ? 'off' : m.state === '+' ? 'mod' : 'cf'}">◫</span>
        <span class="label">{m.path}</span>
        {#if m.state !== '-'}
          <span class="acts"><button class="iconbtn" title="Als Tab öffnen" onclick={stop(() => p.onOpenRepo(m.path))}>↗</button></span>
        {/if}
      </div>
    {/each}
  {/if}

  {#if p.lfs && p.lfs.patterns.length > 0}
    <div class="sec">Git LFS {#if p.lfs.installed}<button title="LFS-Dateien vom Server laden (git lfs pull)" onclick={p.onLfsPull}>↓</button>{/if}</div>
    {#if !p.lfs.installed}
      <div class="item lfs-warn" title="Dieses Repository nutzt Git LFS. Installiere git-lfs, sonst siehst du nur Zeigerdateien."><span class="ico">⚠</span><span class="label">git-lfs nicht installiert</span></div>
    {:else}
      <div class="item" title="Dateien, die im LFS-Speicher liegen"><span class="ico">⛁</span><span class="label">{p.lfs.files} {p.lfs.files === 1 ? 'Datei' : 'Dateien'}</span></div>
    {/if}
    {#each p.lfs.patterns as pat (pat)}
      <div class="item sub" title="In .gitattributes mit LFS verfolgt"><span class="ico">·</span><span class="label mono">{pat}</span></div>
    {/each}
  {/if}

  {#if p.refs.tags.length > 0}<div class="sec">Tags</div>{/if}
  {#each p.refs.tags.slice(0, 50) as t (t)}
    <div class="item" onclick={() => p.onJump(t)} oncontextmenu={(e) => p.onTagMenu(t, e)}>
      <span class="ico">⌂</span><span class="label">{t}</span>
    </div>
  {/each}

  {#if p.refs.stashes.length > 0}<div class="sec">Stashes</div>{/if}
  {#each p.refs.stashes as s (s.hash)}
    <div class="item" title="{s.message}\nKlicken: Vorschau öffnen" onclick={() => p.onStashView(s.index)} oncontextmenu={(e) => p.onStashMenu(s.index, s.message, e)}>
      <span class="ico">⊟</span>
      <span class="label">{s.message.replace(/^(WIP )?[Oo]n [^:]+: /, '')}</span>
      <span class="acts">
        <button class="iconbtn" title="Anwenden und entfernen (pop)" onclick={stop(() => p.onStashApply(s.index, true))}>↥</button>
        <button class="iconbtn" title="Anwenden (behalten)" onclick={stop(() => p.onStashApply(s.index, false))}>⧉</button>
        <button class="iconbtn" title="Verwerfen" onclick={stop(() => p.onStashDrop(s.index))}>✕</button>
      </span>
    </div>
  {/each}
</aside>
