<script lang="ts">
  import { untrack } from 'svelte'
  import type { BranchInfo, Commit, CommitDetails, DiffSource, FileChange, PatchMode, RefsInfo, RepoInfo, ResetMode, StatusInfo } from '../../shared/types'
  import { api } from './api'
  import { unwrap } from './util'
  import History from './components/History.svelte'
  import Sidebar from './components/Sidebar.svelte'
  import DiffView from './components/DiffView.svelte'
  import ChangesList from './components/ChangesList.svelte'
  import CommitBox from './components/CommitBox.svelte'
  import CommitMeta from './components/CommitMeta.svelte'
  import PromptModal, { type PromptSpec } from './components/PromptModal.svelte'
  import ContextMenu, { type MenuItem, type MenuSpec } from './components/ContextMenu.svelte'
  import ConflictView from './components/ConflictView.svelte'
  import { drag, type DragBranch } from './dnd.svelte'
  import { cycleTheme, theme, THEME_LABEL } from './theme.svelte'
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
  let menu = $state.raw<MenuSpec | null>(null)
  let conflict = $state<string | null>(null) // conflicted file open in the editor
  let tick = $state(0) // bumps whenever the working tree was re-read
  let toastId = 0

  const isMac = api.platform === 'darwin'
  const changeCount = $derived(status ? status.staged.length + status.unstaged.length + status.conflicted.length : 0)
  const hasRemote = $derived(refs.remotes.length > 0)
  const localSet = $derived(new Set(refs.branches.filter((b) => !b.remote).map((b) => b.name)))
  const remoteSet = $derived(new Set(refs.branches.filter((b) => b.remote).map((b) => b.name)))
  /** Checked-out branch, null when detached */
  const current = $derived(status && !status.detached ? status.branch : null)
  const OP_LABEL = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-Pick', revert: 'Revert' } as const
  const stageMode = $derived(
    file?.src.kind === 'working' && !file.src.untracked ? (file.src.staged ? ('staged' as const) : ('unstaged' as const)) : null
  )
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

  // Close the conflict editor once the file is resolved
  $effect(() => {
    const s = status
    if (s && conflict && !s.conflicted.includes(conflict)) conflict = null
  })

  // Esc closes the diff or conflict editor and returns to the history
  $effect(() => {
    if (!file && !conflict) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !prompt && !menu) {
        file = null
        conflict = null
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ⌘Z / Ctrl+Z undoes the last git action (text fields keep their own undo)
  $effect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(isMac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (!status?.undo || busy || prompt) return
      e.preventDefault()
      undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // While a branch is dragged, a hint follows the cursor
  $effect(() => {
    const move = (e: DragEvent) => {
      if (!drag.branch) return
      drag.x = e.clientX
      drag.y = e.clientY
    }
    window.addEventListener('dragover', move)
    window.addEventListener('drop', move)
    return () => {
      window.removeEventListener('dragover', move)
      window.removeEventListener('drop', move)
    }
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
    conflict = null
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
    conflict = null
  }

  function openConflict(path: string) {
    file = null
    conflict = path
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

  // ---- undo, partial staging, conflicts ------------------------------------

  const undo = () =>
    run('Rückgängig…', async () => {
      const label = await unwrap(api.undo())
      toast(`Rückgängig gemacht: ${label}`, true)
    })

  async function applyPatch(patch: string, mode: PatchMode, what: string) {
    if (mode === 'discard') {
      const ok = await api.confirm(`${what} verwerfen?`, 'Die Änderungen gehen verloren.', 'Verwerfen')
      if (!ok) return
    }
    run('Übernehme…', () => unwrap(api.applyPatch(patch, mode)))
  }

  const resolve = (path: string, side: 'ours' | 'theirs') =>
    run('Löse…', () => unwrap(api.resolveConflict(path, side)), `${path}: ${side === 'ours' ? 'unsere' : 'deren'} Version übernommen`)

  async function abortOp() {
    const op = status?.operation
    if (!op) return
    const ok = await api.confirm(`${OP_LABEL[op]} abbrechen?`, 'Der Stand vor dem Start wird wiederhergestellt.', 'Abbrechen')
    if (ok) run('Breche ab…', () => unwrap(api.abortOperation()), `${OP_LABEL[op]} abgebrochen`)
  }

  const continueOp = () => run('Fortsetzen…', () => unwrap(api.continueOperation()), 'Fortgesetzt')

  // ---- AI commit messages -------------------------------------------------------

  function askAiKey(invalid: boolean) {
    prompt = {
      title: invalid ? 'API-Schlüssel ungültig' : 'Anthropic-API-Schlüssel',
      hint: invalid
        ? 'Der gespeicherte Schlüssel wurde abgelehnt. Bitte einen gültigen Schlüssel eingeben.'
        : 'Für KI-Commit-Nachrichten. Wird im macOS-Schlüsselbund gespeichert. Leer speichern, um ihn zu entfernen.',
      placeholder: 'sk-ant-…',
      okLabel: 'Speichern',
      secret: true,
      allowEmpty: true,
      onSubmit: (key) => run('Speichere…', () => unwrap(api.setAiKey(key)), key ? 'API-Schlüssel gespeichert' : 'API-Schlüssel entfernt'),
    }
  }

  async function generateMessage(amend: boolean): Promise<{ summary: string; body: string } | null> {
    try {
      const r = await unwrap(api.aiCommitMessage(amend))
      if ('needKey' in r) {
        askAiKey(r.invalid)
        toast(r.invalid ? 'Der API-Schlüssel wurde abgelehnt.' : 'Für KI-Nachrichten wird ein Anthropic-API-Schlüssel benötigt.')
        return null
      }
      if (r.truncated) toast('Sehr großer Diff – Claude hat nur den Anfang und die Dateiübersicht gesehen.', true)
      return r
    } catch (e) {
      toast((e as Error).message)
      return null
    }
  }

  // ---- context menus -----------------------------------------------------------

  const copy = (text: string, what: string) => run('Kopiere…', () => unwrap(api.copy(text)), `${what} kopiert`)
  const rewriting = $derived(!!status?.operation)

  function openMenu(e: MouseEvent, items: MenuItem[]) {
    e.preventDefault()
    menu = { x: e.clientX, y: e.clientY, items }
  }

  async function resetTo(c: Commit, mode: ResetMode) {
    const target = current ?? 'HEAD'
    if (mode === 'hard') {
      const ok = await api.confirm(
        `„${target}“ hart auf ${c.hash.slice(0, 7)} zurücksetzen?`,
        'Alle nicht committeten Änderungen gehen verloren. Commits danach lassen sich mit „Rückgängig“ zurückholen.',
        'Zurücksetzen'
      )
      if (!ok) return
    }
    run('Reset…', () => unwrap(api.reset(c.hash, mode)), `${target} auf ${c.hash.slice(0, 7)} zurückgesetzt`)
  }

  function commitMenu(c: Commit, e: MouseEvent) {
    onSelectCommit(c.hash)
    const short = c.hash.slice(0, 7)
    const target = current ?? 'HEAD'
    const branchesHere = refs.branches.filter((b) => !b.remote && !b.current && b.commit && c.hash.startsWith(b.commit))
    const items: MenuItem[] = [
      ...branchesHere.map((b) => ({ label: `Branch „${b.name}“ auschecken`, action: () => checkout(b) })),
      { label: 'Diesen Commit auschecken (detached)', action: () => run('Checkout…', () => unwrap(api.checkoutCommit(c.hash)), `${short} ausgecheckt`) },
      {
        label: 'Branch hier erstellen…',
        action: () =>
          (prompt = {
            title: `Neuer Branch bei ${short}`,
            placeholder: 'z. B. fix/problem',
            okLabel: 'Erstellen',
            checkbox: 'Direkt auschecken',
            onSubmit: (name, co) => run('Branch…', () => unwrap(api.createBranch(name, co, c.hash)), `Branch ${name} erstellt`),
          }),
      },
      {
        label: 'Tag hier erstellen…',
        action: () =>
          (prompt = {
            title: `Tag bei ${short}`,
            placeholder: 'z. B. v1.2.0',
            okLabel: 'Tag erstellen',
            onSubmit: (name) => run('Tag…', () => unwrap(api.createTag(name, c.hash, '')), `Tag ${name} erstellt`),
          }),
      },
      { sep: true },
      { label: `Cherry-Pick in „${target}“`, disabled: rewriting, action: () => run('Cherry-Pick…', () => unwrap(api.cherryPick(c.hash)), `${short} übernommen`) },
      { label: 'Commit revertieren', disabled: rewriting, action: () => run('Revert…', () => unwrap(api.revert(c.hash)), `${short} revertiert`) },
      { sep: true },
      { heading: `„${target}“ hierher zurücksetzen` },
      { label: 'Soft – Änderungen bleiben gestaged', disabled: rewriting, action: () => resetTo(c, 'soft') },
      { label: 'Mixed – Änderungen bleiben im Arbeitsverzeichnis', disabled: rewriting, action: () => resetTo(c, 'mixed') },
      { label: 'Hard – Änderungen verwerfen…', danger: true, disabled: rewriting, action: () => resetTo(c, 'hard') },
      { sep: true },
      { label: 'SHA kopieren', action: () => copy(c.hash, 'SHA') },
      { label: 'Nachricht kopieren', action: () => copy(c.subject, 'Nachricht') },
    ]
    openMenu(e, items)
  }

  function branchMenu(b: BranchInfo, e: MouseEvent) {
    const items: MenuItem[] = []
    if (!b.current) {
      items.push({ label: b.remote ? 'Als lokalen Branch auschecken' : 'Auschecken', action: () => checkout(b) })
      if (current) {
        items.push(
          { label: `„${b.name}“ in „${current}“ mergen`, disabled: rewriting, action: () => run('Merge…', () => unwrap(api.merge(b.name)), `${b.name} gemergt`) },
          { label: `„${current}“ auf „${b.name}“ rebasen`, disabled: rewriting, action: () => run('Rebase…', () => unwrap(api.rebase(b.name)), `${current} auf ${b.name} rebased`) }
        )
      }
      items.push({ sep: true })
    }
    items.push({
      label: 'Neuer Branch von hier…',
      action: () =>
        (prompt = {
          title: `Neuer Branch von ${b.name}`,
          placeholder: 'z. B. feature/neues-feature',
          okLabel: 'Erstellen',
          checkbox: 'Direkt auschecken',
          onSubmit: (name, co) => run('Branch…', () => unwrap(api.createBranch(name, co, b.name)), `Branch ${name} erstellt`),
        }),
    })
    if (!b.remote) {
      items.push(
        {
          label: 'Umbenennen…',
          action: () =>
            (prompt = {
              title: `Branch „${b.name}“ umbenennen`,
              placeholder: 'Neuer Name',
              okLabel: 'Umbenennen',
              initial: b.name,
              onSubmit: (name) => name !== b.name && run('Umbenennen…', () => unwrap(api.renameBranch(b.name, name)), `Umbenannt in ${name}`),
            }),
        },
        { label: 'Löschen…', danger: true, disabled: b.current, action: () => deleteBranch(b) }
      )
    }
    items.push({ sep: true }, { label: 'Name kopieren', action: () => copy(b.name, 'Name') })
    openMenu(e, items)
  }

  function tagMenu(t: string, e: MouseEvent) {
    openMenu(e, [
      { label: 'Zum Commit springen', action: () => jump(t) },
      { label: 'Name kopieren', action: () => copy(t, 'Name') },
      { sep: true },
      {
        label: 'Tag löschen…',
        danger: true,
        action: async () => {
          const ok = await api.confirm(`Tag „${t}“ löschen?`, 'Nur lokal – ein bereits gepushter Tag bleibt auf dem Remote.', 'Löschen')
          if (ok) run('Lösche…', () => unwrap(api.deleteTag(t)), `Tag ${t} gelöscht`)
        },
      },
    ])
  }

  // Dropping branch A onto branch B offers what GitKraken offers.
  function branchDrop(src: DragBranch, target: string, e: DragEvent) {
    const items: MenuItem[] = [
      { heading: `${src.name} → ${target}` },
      {
        label: `„${src.name}“ in „${target}“ mergen`,
        disabled: rewriting,
        action: () => run('Merge…', () => unwrap(api.mergeInto(src.name, target)), `${src.name} in ${target} gemergt`),
      },
    ]
    if (!src.remote) {
      items.push({
        label: `„${src.name}“ auf „${target}“ rebasen`,
        disabled: rewriting,
        action: () => run('Rebase…', () => unwrap(api.rebaseOnto(src.name, target)), `${src.name} auf ${target} rebased`),
      })
    }
    menu = { x: e.clientX, y: e.clientY, items }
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
      <button class="btn" disabled={!!busy || !status?.undo} onclick={undo} title={status?.undo ? `Rückgängig: ${status.undo} (${isMac ? '⌘' : 'Strg+'}Z)` : 'Nichts zum Rückgängigmachen'}>
        ↶ Rückgängig
      </button>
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

    {#if status?.operation}
      <div class="opbar">
        <span class="op-ico">⚠</span>
        <b>{OP_LABEL[status.operation]} läuft</b>
        {#if status.conflicted.length > 0}
          <span>{status.conflicted.length === 1 ? '1 Datei mit Konflikten' : `${status.conflicted.length} Dateien mit Konflikten`} – in „Änderungen“ lösen</span>
        {:else}
          <span>Alle Konflikte gelöst</span>
        {/if}
        <div class="spacer"></div>
        <button class="btn" disabled={!!busy} onclick={abortOp}>Abbrechen</button>
        <button class="btn primary" disabled={!!busy || status.conflicted.length > 0} onclick={continueOp}>Fortsetzen</button>
      </div>
    {/if}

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
        onBranchMenu={branchMenu}
        onTagMenu={tagMenu}
        onBranchDrop={branchDrop}
      />

      <section class="hist">
        <div class="toolbar">
          <input class="search" placeholder="⌕ Commits, Autoren, Refs oder SHA suchen…" bind:value={filter} />
          <select class="btn" value={allBranches ? 'all' : 'head'} onchange={(e) => (allBranches = e.currentTarget.value === 'all')}>
            <option value="all">Alle Branches</option>
            <option value="head">Nur aktueller Branch</option>
          </select>
        </div>
        <History
          {commits}
          {filter}
          selected={selCommit}
          {scrollTo}
          onSelect={onSelectCommit}
          localBranches={localSet}
          remoteBranches={remoteSet}
          onContext={commitMenu}
          onBranchDrop={branchDrop}
        />
        {#if conflict}
          <div class="diff-overlay">
            <ConflictView
              path={conflict}
              load={() => unwrap(api.readFile(conflict!))}
              onSave={(content) => run('Speichere…', () => unwrap(api.saveResolved(conflict!, content)), 'Konflikt gelöst')}
              onTake={(side) => resolve(conflict!, side)}
              onClose={() => (conflict = null)}
            />
          </div>
        {:else if file}
          <div class="diff-overlay">
            <DiffView
              title={file.key.path}
              subtitle={diffSubtitle}
              {diff}
              loading={diffLoading}
              {stageMode}
              onPatch={applyPatch}
              onClose={() => (file = null)}
            />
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
            {conflict}
            onOpenConflict={openConflict}
            onResolve={resolve}
          />
          <CommitBox
            branch={status.branch}
            stagedCount={status.staged.length}
            busy={!!busy}
            getLastMessage={() => unwrap(api.lastMessage())}
            onCommit={(msg, amend) => run('Commit…', () => unwrap(api.commit(msg, amend)), amend ? 'Commit geändert' : 'Commit erstellt')}
            onGenerate={generateMessage}
            onAiKey={() => askAiKey(false)}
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
      <button class="theme-btn" onclick={cycleTheme} title="Erscheinungsbild wechseln (System → Hell → Dunkel)">◐ {THEME_LABEL[theme.mode]}</button>
      <span>{commits.length >= LOG_LIMIT ? `${LOG_LIMIT}+ Commits` : `${commits.length} Commits`}</span>
      <span title={repo.path}>{repo.path}</span>
    </div>
  {/if}

  {#if prompt}
    <PromptModal spec={prompt} onClose={() => (prompt = null)} />
  {/if}
  {#if drag.branch && (drag.x || drag.y)}
    <div class="drag-hint" class:ok={!!drag.over} style:left="{drag.x + 18}px" style:top="{drag.y + 16}px">
      {#if drag.over}
        <div><b>{drag.branch.name}</b> → <b>{drag.over}</b></div><span>Loslassen: mergen{drag.branch.remote ? '' : ' oder rebasen'}</span>
      {:else}
        <b>{drag.branch.name}</b><span>Auf einen lokalen Branch ziehen</span>
      {/if}
    </div>
  {/if}
  {#if menu}
    <ContextMenu spec={menu} onClose={() => (menu = null)} />
  {/if}
  <div class="toasts">
    {#each toasts as t (t.id)}
      <div class="toast" class:ok={t.ok}>{t.text}</div>
    {/each}
  </div>
</div>
