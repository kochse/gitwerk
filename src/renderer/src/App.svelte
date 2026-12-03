<script lang="ts">
  import { untrack } from 'svelte'
  import type { BranchInfo, Commit, CommitDetails, DiffSource, FileChange, RefsInfo, RepoInfo, StatusInfo } from '../../shared/types'
  import { api } from './api'
  import { unwrap } from './util'
  import History from './components/History.svelte'
  import Sidebar from './components/Sidebar.svelte'
  import DiffView from './components/DiffView.svelte'
  import ChangesList from './components/ChangesList.svelte'
  import CommitBox from './components/CommitBox.svelte'
  import CommitMeta from './components/CommitMeta.svelte'
  import PromptModal, { type PromptSpec } from './components/PromptModal.svelte'
  import type { FileKey } from './components/types'

  const LOG_LIMIT = 5000
  const EMPTY_REFS: RefsInfo = { branches: [], tags: [], remotes: [], stashes: [] }

  interface Toast {
    id: number
    text: string
    ok?: boolean
  }

  let repo = $state<RepoInfo | null>(null)
  let recent = $state<string[]>([])
  let status = $state<StatusInfo | null>(null)
  let commits = $state.raw<Commit[]>([])
  let refs = $state.raw<RefsInfo>(EMPTY_REFS)
  let allBranches = $state(true)
  let filter = $state('')
  let tab = $state<'changes' | 'commit'>('changes')
  let selCommit = $state<string | null>(null)
  let scrollTo = $state<{ hash: string; n: number } | null>(null)
  let details = $state.raw<CommitDetails | null>(null)
  let file = $state.raw<{ key: FileKey; src: DiffSource } | null>(null)
  let diff = $state<string | null>(null)
  let diffLoading = $state(false)
  let busy = $state<string | null>(null)
  let toasts = $state<Toast[]>([])
  let prompt = $state.raw<PromptSpec | null>(null)
  let tick = $state(0) // bumps whenever the working tree was re-read
  let toastId = 0

  const isMac = api.platform === 'darwin'
  const changeCount = $derived(status ? status.staged.length + status.unstaged.length + status.conflicted.length : 0)
  const hasRemote = $derived(refs.remotes.length > 0)
  const diffSubtitle = $derived(
    !file ? '' : file.key.kind === 'working' ? (file.key.staged ? 'Staged' : 'Arbeitsverzeichnis') : `Commit ${file.key.hash.slice(0, 7)}`
  )

  function toast(text: string, ok = false) {
    const id = ++toastId
    toasts.push({ id, text, ok })
    setTimeout(() => (toasts = toasts.filter((t) => t.id !== id)), ok ? 2500 : 7000)
  }

  async function refresh() {
    try {
      const [s, l, r] = await Promise.all([
        unwrap(api.status()),
        unwrap(api.log({ all: allBranches, limit: LOG_LIMIT })),
        unwrap(api.refs()),
      ])
      status = s
      commits = l
      refs = r
      tick++
    } catch (e) {
      toast((e as Error).message)
    }
  }

  /** Runs a git action with a busy indicator, error toast and refresh. */
  async function run(label: string, fn: () => Promise<unknown>, success?: string): Promise<boolean> {
    busy = label
    try {
      await fn()
      if (success) toast(success, true)
      return true
    } catch (e) {
      toast((e as Error).message)
      return false
    } finally {
      busy = null
      refresh()
    }
  }

  // A repository may already be open (command line argument)
  unwrap(api.current())
    .then((r) => r && (repo = r))
    .catch(() => {})

  // Recent list for the start page
  $effect(() => {
    repo
    unwrap(api.recent())
      .then((r) => (recent = r))
      .catch(() => {})
  })

  // Load repository data and follow changes on disk
  $effect(() => {
    if (!repo) return
    allBranches
    untrack(refresh)
    return api.onChanged(refresh)
  })

  // Commit details
  $effect(() => {
    const hash = selCommit
    if (!hash) {
      details = null
      return
    }
    let live = true
    unwrap(api.commitDetails(hash))
      .then((d) => live && (details = d))
      .catch((e) => toast(e.message))
    return () => (live = false)
  })

  // Diff of the selected file (reloads for working files when the tree changes)
  $effect(() => {
    const f = file
    if (!f) {
      diff = null
      return
    }
    if (f.src.kind === 'working') tick
    let live = true
    diffLoading = true
    unwrap(api.diff(f.src))
      .then((d) => live && (diff = d))
      .catch((e) => live && (diff = `\\ ${e.message}`))
      .finally(() => live && (diffLoading = false))
    return () => (live = false)
  })

  // Drop the selection of working files that disappeared
  $effect(() => {
    const s = status
    const f = untrack(() => file)
    if (!s || f?.key.kind !== 'working') return
    const k = f.key
    const list = k.staged ? s.staged : s.unstaged
    if (!list.some((x) => x.path === k.path)) file = null
  })

  // Esc closes the diff and returns to the history
  $effect(() => {
    if (!file) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !prompt) file = null
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  async function openRepo(fn: () => Promise<RepoInfo | null>) {
    try {
      busy = 'Öffne…'
      const r = await fn()
      if (!r) return
      repo = r
      selCommit = null
      file = null
      filter = ''
      tab = 'changes'
    } catch (e) {
      toast((e as Error).message)
    } finally {
      busy = null
    }
  }

  async function closeRepo() {
    await api.close()
    repo = null
    status = null
    commits = []
    refs = EMPTY_REFS
  }

  function selectWorking(f: FileChange, staged: boolean) {
    file = {
      key: { kind: 'working', staged, path: f.path },
      src: { kind: 'working', path: f.path, staged, untracked: f.code === '?' },
    }
  }

  function selectCommitFile(f: FileChange) {
    if (!details) return
    file = { key: { kind: 'commit', hash: details.hash, path: f.path }, src: { kind: 'commit', hash: details.hash, path: f.path } }
  }

  function onSelectCommit(hash: string) {
    selCommit = hash
    tab = 'commit'
    file = null
  }

  function jump(name: string) {
    const c = commits.find((c) => c.refs.some((r) => r === name || r === `HEAD -> ${name}` || r === `tag: ${name}`))
    if (c) {
      onSelectCommit(c.hash)
      scrollTo = { hash: c.hash, n: (scrollTo?.n ?? 0) + 1 }
    }
  }

  function setTab(t: 'changes' | 'commit') {
    tab = t
    file = null
  }

  const checkout = (b: BranchInfo) =>
    run('Checkout…', () => unwrap(api.checkout(b.name, b.remote)), `Ausgecheckt: ${b.remote ? b.name.split('/').slice(1).join('/') : b.name}`)

  const newBranch = () =>
    (prompt = {
      title: 'Neuer Branch',
      placeholder: 'z. B. feature/neues-feature',
      okLabel: 'Erstellen',
      checkbox: 'Direkt auschecken',
      onSubmit: (name, co) => run('Branch…', () => unwrap(api.createBranch(name, co)), `Branch ${name} erstellt`),
    })

  const stash = () =>
    (prompt = {
      title: 'Änderungen stashen',
      placeholder: 'Nachricht (optional)',
      okLabel: 'Stash',
      onSubmit: (msg) => run('Stash…', () => unwrap(api.stash(msg)), 'Änderungen gestasht'),
    })

  const clone = () =>
    (prompt = {
      title: 'Repository klonen',
      placeholder: 'https://github.com/user/repo.git',
      okLabel: 'Zielordner wählen…',
      onSubmit: (url) => openRepo(() => unwrap(api.clone(url))),
    })

  async function discard(f: FileChange) {
    const ok = await api.confirm(
      `Änderungen an „${f.path}“ verwerfen?`,
      f.code === '?' ? 'Die neue Datei wird gelöscht.' : 'Die Änderungen gehen verloren.',
      'Verwerfen'
    )
    if (ok) run('Verwerfe…', () => unwrap(api.discard(f)))
  }

  async function deleteBranch(b: BranchInfo) {
    const ok = await api.confirm(`Branch „${b.name}“ löschen?`, 'Nur möglich, wenn er vollständig gemergt ist.', 'Löschen')
    if (ok) run('Lösche…', () => unwrap(api.deleteBranch(b.name)), `Branch ${b.name} gelöscht`)
  }

  async function merge(b: BranchInfo) {
    const ok = await api.confirm(`„${b.name}“ in „${status?.branch}“ mergen?`, '', 'Mergen')
    if (ok) run('Merge…', () => unwrap(api.merge(b.name)), `${b.name} gemergt`)
  }

  async function dropStash(i: number) {
    const ok = await api.confirm(`Stash ${i} verwerfen?`, 'Das kann nicht rückgängig gemacht werden.', 'Verwerfen')
    if (ok) run('Stash…', () => unwrap(api.stashDrop(i)))
  }
</script>

<div class="app">
  {#if !repo}
    <div class="titlebar electrobun-webkit-app-region-drag" class:mac={isMac}><div class="spacer"></div></div>
    <div class="welcome">
      <div class="card">
        <h1>Git<span>werk</span></h1>
        <p class="dim">Öffne ein lokales Repository oder klone eines.</p>
        <div class="row">
          <button class="btn primary" onclick={() => openRepo(() => unwrap(api.openDialog()))}>Repository öffnen…</button>
          <button class="btn" onclick={clone}>Klonen…</button>
          {#if busy}<span class="spin"></span>{/if}
        </div>
        {#if recent.length > 0}
          <div class="recent">
            <div class="sec" style="padding: 8px 10px 4px">Zuletzt geöffnet</div>
            {#each recent as p (p)}
              <button onclick={() => openRepo(() => unwrap(api.open(p)))}>
                {p.split(/[\\/]/).pop()}
                <small>{p}</small>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  {:else}
    <div class="titlebar electrobun-webkit-app-region-drag" class:mac={isMac}>
      <button class="repo-name" title="Anderes Repository öffnen" onclick={closeRepo}>
        📁 {repo.name} <span class="dim">▾</span>
      </button>
      <div class="chip" title={status?.tracking ? `verfolgt ${status.tracking}` : 'kein Upstream'}>
        <span class="dot" style:background={status?.detached ? 'var(--yellow)' : undefined}></span>
        ⎇ {status?.detached ? 'detached HEAD' : (status?.branch ?? '…')}
      </div>
      {#if busy}<span class="spin" title={busy}></span>{/if}
      <div class="spacer"></div>
      <button class="btn" disabled={!!busy || !hasRemote} onclick={() => run('Fetch…', () => unwrap(api.fetch()), 'Fetch abgeschlossen')}>↓ Fetch</button>
      <button class="btn" disabled={!!busy || !status?.tracking} onclick={() => run('Pull…', () => unwrap(api.pull()), 'Pull abgeschlossen')}>
        ⇣ Pull {#if status?.behind}<b>{status.behind}</b>{/if}
      </button>
      <button class="btn" disabled={!!busy || !hasRemote} onclick={() => run('Push…', () => unwrap(api.push()), 'Push abgeschlossen')}>
        ⇡ Push {#if status?.ahead}<b>{status.ahead}</b>{/if}
      </button>
      <button class="btn" disabled={!!busy} onclick={newBranch}>⑂ Branch</button>
      <button class="btn" disabled={!!busy || changeCount === 0} onclick={stash}>⊟ Stash</button>
    </div>

    <div class="main">
      <Sidebar
        {refs}
        {changeCount}
        {tab}
        onTab={setTab}
        onCheckout={checkout}
        onNewBranch={newBranch}
        onMerge={merge}
        onDeleteBranch={deleteBranch}
        onJump={jump}
        onStashApply={(i, pop) => run('Stash…', () => unwrap(api.stashApply(i, pop)), pop ? 'Stash angewendet und entfernt' : 'Stash angewendet')}
        onStashDrop={dropStash}
      />

      <section class="hist">
        <div class="toolbar">
          <input class="search" placeholder="⌕ Commits, Autoren, Refs oder SHA suchen…" bind:value={filter} />
          <select class="btn" value={allBranches ? 'all' : 'head'} onchange={(e) => (allBranches = e.currentTarget.value === 'all')}>
            <option value="all">Alle Branches</option>
            <option value="head">Nur aktueller Branch</option>
          </select>
        </div>
        <History {commits} {filter} selected={selCommit} {scrollTo} onSelect={onSelectCommit} />
        {#if file}
          <div class="diff-overlay">
            <DiffView title={file.key.path} subtitle={diffSubtitle} {diff} loading={diffLoading} onClose={() => (file = null)} />
          </div>
        {/if}
      </section>

      <section class="detail">
        <div class="tabs">
          <button class:on={tab === 'changes'} onclick={() => setTab('changes')}>
            Änderungen{#if changeCount > 0}<span class="badge">{changeCount}</span>{/if}
          </button>
          <button class:on={tab === 'commit'} onclick={() => setTab('commit')}>Commit-Details</button>
        </div>
        {#if tab === 'changes' && status}
          <ChangesList
            {status}
            selected={file?.key ?? null}
            onSelect={selectWorking}
            onStage={(p) => run('Stage…', () => unwrap(api.stage(p)))}
            onUnstage={(p) => run('Unstage…', () => unwrap(api.unstage(p)))}
            onDiscard={discard}
          />
          <CommitBox
            branch={status.branch}
            stagedCount={status.staged.length}
            busy={!!busy}
            getLastMessage={() => unwrap(api.lastMessage())}
            onCommit={(msg, amend) => run('Commit…', () => unwrap(api.commit(msg, amend)), amend ? 'Commit geändert' : 'Commit erstellt')}
          />
        {/if}
        {#if tab === 'commit'}
          {#if details}
            <CommitMeta d={details} selected={file?.key ?? null} onSelect={selectCommitFile} />
          {:else}
            <div class="empty">Commit im Verlauf auswählen</div>
          {/if}
        {/if}
      </section>
    </div>

    <div class="status">
      <span>⎇ {status?.branch ?? '—'}</span>
      {#if status?.tracking}<span>↑{status.ahead} ↓{status.behind} gegenüber {status.tracking}</span>{/if}
      {#if status}<span>{status.staged.length} staged · {status.unstaged.length} geändert</span>{/if}
      <div class="spacer"></div>
      <span>{commits.length >= LOG_LIMIT ? `${LOG_LIMIT}+ Commits` : `${commits.length} Commits`}</span>
      <span title={repo.path}>{repo.path}</span>
    </div>
  {/if}

  {#if prompt}
    <PromptModal spec={prompt} onClose={() => (prompt = null)} />
  {/if}
  <div class="toasts">
    {#each toasts as t (t.id)}
      <div class="toast" class:ok={t.ok}>{t.text}</div>
    {/each}
  </div>
</div>
