<script lang="ts">
  import { untrack } from 'svelte'
  import type {
    AiSplitResult,
    BranchInfo,
    ChecksInfo,
    DeletedBranch,
    ReflogEntry,
    Commit,
    CommitDetails,
    DiffSource,
    FileChange,
    GitHubInfo,
    MergeMode,
    PatchMode,
    PullRequest,
    RebaseStep,
    RefsInfo,
    RemoteProgress,
    RepoInfo,
    ResetMode,
    SplitCommit,
    StatusInfo,
    Submodule,
    SummarySpec,
    Tabs,
    Worktree,
    LfsInfo,
    PickaxeMode,
    PullMode,
    ReviewFinding,
    AiReviewResult,
    ExplainSpec,
    NewPullRequest,
    BlameLine,
  } from '../../shared/types'
  import { api } from './api'
  import { GitError, matchesCommit, unwrap } from './util'
  import CommandPalette, { type Command } from './components/CommandPalette.svelte'
  import RebaseModal from './components/RebaseModal.svelte'
  import FileView from './components/FileView.svelte'
  import SplitModal from './components/SplitModal.svelte'
  import TextModal from './components/TextModal.svelte'
  import ReflogModal from './components/ReflogModal.svelte'
  import CompareView from './components/CompareView.svelte'
  import StashView from './components/StashView.svelte'
  import RepoConfigModal from './components/RepoConfigModal.svelte'
  import SettingsModal, { type SettingsSection } from './components/SettingsModal.svelte'
  import History from './components/History.svelte'
  import Sidebar from './components/Sidebar.svelte'
  import DiffView from './components/DiffView.svelte'
  import ChangesList from './components/ChangesList.svelte'
  import CommitBox from './components/CommitBox.svelte'
  import CommitMeta from './components/CommitMeta.svelte'
  import PromptModal, { type PromptSpec } from './components/PromptModal.svelte'
  import ContextMenu, { type MenuItem, type MenuSpec } from './components/ContextMenu.svelte'
  import ConflictView from './components/ConflictView.svelte'
  import ImageDiff from './components/ImageDiff.svelte'
  import ReviewPanel from './components/ReviewPanel.svelte'
  import PrModal from './components/PrModal.svelte'
  import MultiPanel from './components/MultiPanel.svelte'
  import { drag, isCommit, type DragSource } from './dnd.svelte'
  import { cycleTheme, setTheme, theme, THEME_LABEL } from './theme.svelte'
  import { every, prefs, setPref } from './prefs.svelte'
  import type { FileKey } from './components/types'

  const LOG_LIMIT = 5000
  const EMPTY_REFS: RefsInfo = { branches: [], tags: [], remotes: [], stashes: [] }

  interface Toast {
    id: number
    text: string
    ok?: boolean
    /** ways out, e.g. "Änderungen stashen" */
    actions?: { label: string; run: () => void }[]
    /** git's own output */
    detail?: string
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
  let scrollTo = $state<{ hash: string; n: number; nearest?: boolean } | null>(null)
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

  let tabsInfo = $state.raw<Tabs>({ tabs: [], active: null })
  let progress = $state.raw<RemoteProgress>(null)
  let palette = $state(false)
  let rebase = $state.raw<{ from: string; branch: string; commits: Commit[] } | null>(null)
  let fileView = $state.raw<{ path: string; mode: 'history' | 'blame' } | null>(null)
  let compareMark = $state<string | null>(null)
  let compareSpec = $state.raw<{ from: string; to: string; threeDot: boolean } | null>(null)
  let stashView = $state<number | null>(null)
  let configOpen = $state(false)
  let split = $state.raw<Extract<AiSplitResult, { commits: SplitCommit[] }> | null>(null)
  let splitting = $state(false)
  let reflogOpen = $state(false)
  let settings = $state<SettingsSection | null>(null)
  let textOut = $state.raw<{ title: string; text: string; hint?: string } | null>(null)
  let worktrees = $state.raw<Worktree[]>([])
  let submodules = $state.raw<Submodule[]>([])
  let gh = $state.raw<GitHubInfo | null>(null)
  let selChecks = $state.raw<ChecksInfo | null>(null)
  let lfs = $state.raw<LfsInfo | null>(null)
  /** further selected commits in the history (⌘/Strg-click, Shift-click) */
  let multi = $state.raw<string[]>([])
  let multiFiles = $state.raw<FileChange[] | null>(null)
  let multiError = $state<string | null>(null)
  let multiRange = $state.raw<{ from: string; to: string; sorted: string[] } | null>(null)
  /** code search: -S (string) / -G (regex); text = the normal filter */
  let searchMode = $state<'text' | PickaxeMode>('text')
  let pickaxeHits = $state.raw<Commit[] | null>(null)
  let pickaxeBusy = $state(false)
  let sigs = $state.raw<Record<string, string>>({})
  let signer = $state.raw<{ status: string; signer: string; key: string } | null>(null)
  let reviewResult = $state.raw<Extract<AiReviewResult, { scope: unknown }> | null>(null)
  let reviewing = $state(false)
  let activeFinding = $state.raw<ReviewFinding | null>(null)
  let focusLine = $state.raw<{ line: number; n: number } | null>(null)
  let prOpen = $state(false)
  const autoFetch = $derived(prefs.autoFetch)

  const isMac = api.platform === 'darwin'
  const changeCount = $derived(status ? status.staged.length + status.unstaged.length + status.conflicted.length : 0)
  const hasRemote = $derived(refs.remotes.length > 0)
  const localSet = $derived(new Set(refs.branches.filter((b) => !b.remote).map((b) => b.name)))
  const remoteSet = $derived(new Set(refs.branches.filter((b) => b.remote).map((b) => b.name)))
  /** Checked-out branch, null when detached */
  const current = $derived(status && !status.detached ? status.branch : null)
  const OP_LABEL = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-Pick', revert: 'Revert' } as const
  const stageMode = $derived(
    file?.src.kind !== 'working'
      ? null
      : file.src.untracked
        ? ('untracked' as const)
        : file.src.staged
          ? ('staged' as const)
          : ('unstaged' as const)
  )
  const diffSubtitle = $derived(
    !file
      ? ''
      : file.key.kind === 'working'
        ? file.key.staged
          ? 'Staged'
          : 'Arbeitsverzeichnis'
        : file.key.kind === 'range'
          ? `${file.key.from.replace(/\^$/, '').slice(0, 7)}…${file.key.to.slice(0, 7)}`
          : `Commit ${file.key.hash.slice(0, 7)}`
  )
  const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i
  const fileIsImage = $derived(!!file && IMAGE.test(file.key.path))
  /** review notes that belong to the diff on screen */
  const diffNotes = $derived.by((): ReviewFinding[] => {
    const r = reviewResult
    if (!r || !file) return []
    const k = file.key
    const fits =
      (r.scope.kind === 'staged' && k.kind === 'working' && k.staged) ||
      (r.scope.kind === 'unpushed' && k.kind === 'range' && k.from === r.scope.from && k.to === r.scope.to)
    return fits ? r.findings.filter((f) => f.path === k.path) : []
  })

  function toast(text: string, ok = false, extra: Pick<Toast, 'actions' | 'detail'> = {}) {
    const id = ++toastId
    toasts.push({ id, text, ok, ...extra })
    setTimeout(() => closeToast(id), extra.actions?.length ? 15000 : ok ? 2500 : 8000)
  }
  const closeToast = (id: number) => (toasts = toasts.filter((t) => t.id !== id))

  /** Shows an error with the way out its code allows; `retry` repeats the failed action, `label` names it. */
  function showError(e: unknown, retry?: () => void, label?: string) {
    const err = e as GitError
    const actions: { label: string; run: () => void }[] = []
    switch (err.code) {
      case 'local-changes':
      case 'untracked-overwritten':
        actions.push({ label: 'Änderungen stashen…', run: stash })
        break
      case 'push-rejected':
        actions.push({ label: 'Pull', run: () => pullNow() }, { label: 'Force-Push (sicher)…', run: forcePush })
        break
      case 'stale-lease':
        actions.push({ label: 'Fetch', run: fetchNow })
        break
      case 'no-ff':
        actions.push({ label: 'Pull mit Rebase', run: () => pullNow('rebase') }, { label: 'Pull mit Merge', run: () => pullNow('merge') })
        break
      case 'signing':
        actions.push({ label: 'Einstellungen öffnen', run: () => (settings = 'signing') })
        break
      case undefined:
        // an error Gitwerk has no own explanation for: Claude can explain it
        if (label && err.message) actions.push({ label: '✨ Erklären', run: () => explainNow({ kind: 'error', message: err.message, action: label }, 'Fehler erklärt') })
        break
      case 'identity':
        actions.push({ label: 'Einstellungen öffnen', run: () => (settings = 'git') })
        break
      case 'auth':
        actions.push({ label: 'GitHub-Token festlegen', run: () => (settings = 'github') })
        break
      case 'network':
      case 'locked':
        if (retry) actions.push({ label: 'Erneut versuchen', run: retry })
        break
    }
    toast(err.message, false, { actions, detail: err.detail })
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
      // side lists: failures here should not hide the main data
      Promise.all([unwrap(api.worktrees()).catch(() => []), unwrap(api.submodules()).catch(() => []), unwrap(api.lfs()).catch(() => null)]).then(([w, m, l]) => {
        worktrees = w
        submodules = m
        lfs = l
      })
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
      showError(e, () => run(label, fn, success), label)
      return false
    } finally {
      busy = null
      refresh()
    }
  }

  // A repository may already be open (command line argument, restored tabs)
  unwrap(api.current())
    .then((r) => r && (repo = r))
    .catch(() => {})

  // Tabs follow the open repository
  $effect(() => {
    repo
    unwrap(api.tabs())
      .then((t) => (tabsInfo = t))
      .catch(() => {})
  })

  // Menu commands from the main process (Gitwerk → Einstellungen…, ⌘,)
  $effect(() => api.onCommand((name) => name === 'settings' && (settings = 'general')))

  // Progress of fetch, pull, push, clone
  $effect(() => api.onProgress((p) => (progress = p)))

  // GitHub: pull requests and CI of HEAD; on open, every minute and after network actions
  let ghSeq = 0
  let lastCi: { sha: string; state: string } | null = null
  function loadGithub() {
    if (!repo) return
    const seq = ++ghSeq
    unwrap(api.github())
      .then((g) => {
        if (seq !== ghSeq) return
        gh = g
        // a system notification when the CI of HEAD finishes
        const sha = commits.find((c) => c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> ')))?.hash ?? ''
        const st = g?.checks?.state
        if (st && sha) {
          if (lastCi?.sha === sha && lastCi.state === 'pending' && (st === 'success' || st === 'failure'))
            notify(st === 'success' ? 'CI erfolgreich' : 'CI fehlgeschlagen', `${repo?.name}: ${g!.checks!.total} Checks${st === 'failure' ? `, ${g!.checks!.failed} fehlgeschlagen` : ''}`)
          lastCi = { sha, state: st }
        }
      })
      .catch(() => seq === ghSeq && (gh = null))
  }

  /** A system notification, only while Gitwerk is in the background. */
  function notify(title: string, body: string) {
    if (!prefs.notify || document.hasFocus() || typeof Notification === 'undefined') return
    const show = () => new Notification(title, { body, silent: false }).addEventListener('click', () => window.focus())
    if (Notification.permission === 'granted') show()
    else if (Notification.permission !== 'denied') Notification.requestPermission().then((p) => p === 'granted' && show())
  }
  $effect(() => {
    if (!repo) return
    gh = null
    untrack(loadGithub)
    const t = setInterval(loadGithub, 60_000)
    return () => clearInterval(t)
  })

  // CI status of the selected commit
  $effect(() => {
    const hash = selCommit
    selChecks = null
    if (!hash || !gh) return
    let live = true
    const t = setTimeout(() => {
      unwrap(api.githubChecks(hash))
        .then((c) => live && (selChecks = c))
        .catch(() => {})
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  })

  // Automatic fetch in the background, with a note when remote branches moved
  async function backgroundFetch() {
    if (!repo || busy || progress || refs.remotes.length === 0) return
    const before = new Map(refs.branches.filter((b) => b.remote).map((b) => [b.name, b.commit]))
    try {
      await unwrap(api.fetch(true))
    } catch {
      return // offline or no access: try again next time
    }
    await refresh()
    const moved = refs.branches.filter((b) => b.remote && before.get(b.name) !== b.commit).map((b) => b.name)
    if (moved.length) {
      const text = `Neue Commits auf ${moved.slice(0, 3).join(', ')}${moved.length > 3 ? ` und ${moved.length - 3} weiteren` : ''}`
      toast(text, true)
      notify(repo?.name ?? 'Gitwerk', text)
    }
    loadGithub()
  }
  $effect(() => {
    if (!repo || !autoFetch) return
    const first = setTimeout(backgroundFetch, 15_000)
    const t = setInterval(backgroundFetch, prefs.fetchMinutes * 60 * 1000)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  })

  function toggleAutoFetch() {
    setPref('autoFetch', !prefs.autoFetch)
    toast(prefs.autoFetch ? `Automatischer Fetch an (${every(prefs.fetchMinutes)})` : 'Automatischer Fetch aus', true)
  }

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
    signer = null
    unwrap(api.commitDetails(hash))
      .then((d) => live && (details = d))
      .catch((e) => toast(e.message))
    unwrap(api.signer(hash))
      .then((x) => live && (signer = x))
      .catch(() => {})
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
    if (!file && !conflict && !fileView && !compareSpec && stashView === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !prompt && !menu && !palette && !rebase && !split && !textOut && !prOpen && !reflogOpen && !configOpen && !settings) {
        file = null
        conflict = null
        fileView = null
        compareSpec = null
        stashView = null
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

  // Side panels can be hidden (⌘B left, ⌥⌘B right); remembered across starts.
  let showLeft = $state(localStorage.getItem('gitwerk.showLeft') !== '0')
  let showRight = $state(localStorage.getItem('gitwerk.showRight') !== '0')
  function toggleLeft() {
    showLeft = !showLeft
    localStorage.setItem('gitwerk.showLeft', showLeft ? '1' : '0')
  }
  function toggleRight() {
    showRight = !showRight
    localStorage.setItem('gitwerk.showRight', showRight ? '1' : '0')
  }
  const mainCols = $derived(`${showLeft ? '230px ' : ''}minmax(0, 1fr)${showRight ? ' 440px' : ''}`)

  // ⌘K / Ctrl+K: command palette. Arrow keys / j k move through the history or the file list,
  // Enter opens the first file of a commit, S stages or unstages the selected file.
  const modalOpen = $derived(!!(prompt || menu || palette || rebase || split || textOut || reflogOpen || configOpen || settings || prOpen))
  $effect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!prompt && !rebase && !split && !textOut && !reflogOpen && !configOpen && !settings && !prOpen) palette = !palette
        return
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'b' && repo && !modalOpen) {
        e.preventDefault()
        if (e.altKey) toggleRight()
        else toggleLeft()
        return
      }
      if (e.key === 'Escape' && multi.length && !file && !fileView && !modalOpen) {
        multi = []
        return
      }
      if (mod || e.altKey || !repo || modalOpen || conflict) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      const key = e.key
      if (key === 'ArrowDown' || key === 'j') move(1)
      else if (key === 'ArrowUp' || key === 'k') move(-1)
      else if (key === 'Enter' && tab === 'commit' && details?.files[0] && !file) selectCommitFile(details.files[0])
      else if ((key === 's' || key === 'S') && file?.key.kind === 'working') {
        const k = file.key
        if (k.staged) run('Unstage…', () => unwrap(api.unstage([k.path])))
        else run('Stage…', () => unwrap(api.stage([k.path])))
      } else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  function move(delta: number) {
    if (tab === 'changes' && status) {
      const list = [...status.staged.map((f) => ({ f, staged: true })), ...status.unstaged.map((f) => ({ f, staged: false }))]
      if (list.length === 0) return
      const k = file?.key.kind === 'working' ? file.key : null
      const i = k ? list.findIndex((x) => x.staged === k.staged && x.f.path === k.path) : -1
      const next = list[Math.max(0, Math.min(list.length - 1, i === -1 ? (delta > 0 ? 0 : list.length - 1) : i + delta))]
      selectWorking(next.f, next.staged)
      return
    }
    const list = visibleCommits
    if (list.length === 0) return
    const i = selCommit ? list.findIndex((c) => c.hash === selCommit) : -1
    const next = list[Math.max(0, Math.min(list.length - 1, i === -1 ? 0 : i + delta))]
    onSelectCommit(next.hash)
    scrollTo = { hash: next.hash, n: (scrollTo?.n ?? 0) + 1, nearest: true }
  }

  // While a branch or commit is dragged, a hint follows the cursor
  $effect(() => {
    const move = (e: DragEvent) => {
      if (!drag.branch && !drag.commit) return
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
      if (r.path !== repo?.path) {
        selCommit = null
        multi = []
        file = null
        conflict = null
        fileView = null
        compareMark = null
        compareSpec = null
        stashView = null
        filter = ''
        searchMode = 'text'
        pickaxeHits = null
        sigs = {}
        lfs = null
        tab = 'changes'
      }
      repo = r
    } catch (e) {
      toast((e as Error).message)
    } finally {
      busy = null
    }
  }

  function clearRepo() {
    repo = null
    status = null
    commits = []
    refs = EMPTY_REFS
    worktrees = []
    submodules = []
    gh = null
    lfs = null
    file = null
    conflict = null
    fileView = null
    compareMark = null
    compareSpec = null
    stashView = null
    pickaxeHits = null
    sigs = {}
    multi = []
    selCommit = null
  }

  /** "+" tab: the start page, the open tabs stay. */
  async function newTab() {
    await api.close()
    clearRepo()
    tabsInfo = await unwrap(api.tabs()).catch(() => tabsInfo)
  }

  const switchTab = (path: string) => path !== repo?.path && openRepo(() => unwrap(api.open(path)))

  async function closeTab(path: string) {
    try {
      const t = await unwrap(api.closeTab(path))
      tabsInfo = t
      if (!t.active) clearRepo()
      else if (t.active !== repo?.path) await openRepo(() => unwrap(api.current()))
    } catch (e) {
      toast((e as Error).message)
    }
  }

  function selectWorking(f: FileChange, staged: boolean) {
    conflict = null
    compareSpec = null
    stashView = null
    file = {
      key: { kind: 'working', staged, path: f.path },
      src: { kind: 'working', path: f.path, staged, untracked: f.code === '?' },
    }
  }

  function selectCommitFile(f: FileChange) {
    if (!details) return
    compareSpec = null
    stashView = null
    file = { key: { kind: 'commit', hash: details.hash, path: f.path }, src: { kind: 'commit', hash: details.hash, path: f.path } }
  }

  function openFileView(path: string, mode: 'history' | 'blame') {
    file = null
    conflict = null
    compareSpec = null
    stashView = null
    fileView = { path, mode }
  }

  function fileMenu(path: string, e: MouseEvent, extra: MenuItem[] = [], after: MenuItem[] = []) {
    openMenu(e, [
      ...extra,
      { label: 'Datei-Historie', action: () => openFileView(path, 'history') },
      { label: 'Blame', action: () => openFileView(path, 'blame') },
      { sep: true },
      { label: 'Im Editor öffnen', action: () => openEditor(path) },
      { label: `Im ${FOLDER_APP} zeigen`, action: () => showFolder(path) },
      { label: 'Pfad kopieren', action: () => copy(path, 'Pfad') },
      ...(after.length ? [{ sep: true } as MenuItem, ...after] : []),
    ])
  }

  function gitignoreItems(path: string): MenuItem[] {
    const items: MenuItem[] = [
      { heading: 'Zu .gitignore hinzufügen' },
      { label: path, action: () => run('.gitignore…', () => unwrap(api.addToGitignore(path)), `${path} ignoriert`) },
    ]
    const slash = path.lastIndexOf('/')
    if (slash > 0) {
      const dir = path.slice(0, slash + 1)
      items.push({ label: `Ordner „${dir}“`, action: () => run('.gitignore…', () => unwrap(api.addToGitignore(dir)), `${dir} ignoriert`) })
    }
    const base = slash >= 0 ? path.slice(slash + 1) : path
    const dot = base.lastIndexOf('.')
    if (dot > 0) {
      const ext = `*${base.slice(dot)}`
      items.push({ label: `Endung „${ext}“`, action: () => run('.gitignore…', () => unwrap(api.addToGitignore(ext)), `${ext} ignoriert`) })
    }
    return items
  }

  function workingFileMenu(f: FileChange, staged: boolean, e: MouseEvent) {
    const extra: MenuItem[] = staged
      ? [{ label: 'Unstage', action: () => run('Unstage…', () => unwrap(api.unstage([f.path]))) }]
      : [
          { label: 'Stage', action: () => run('Stage…', () => unwrap(api.stage([f.path]))) },
          { label: 'Änderungen verwerfen…', danger: true, action: () => discard(f) },
        ]
    extra.push({
      label: 'Nur diese Datei stashen…',
      action: () =>
        (prompt = {
          title: `„${f.path}“ stashen`,
          placeholder: 'Nachricht (optional)',
          okLabel: 'Stash',
          allowEmpty: true,
          onSubmit: (msg) => run('Stash…', () => unwrap(api.stash(msg, { paths: [f.path] })), `${f.path} gestasht`),
        }),
    })
    fileMenu(f.path, e, [...extra, { sep: true }], f.code === '?' ? ignoreItems(f.path) : [])
  }

  function onSelectCommit(hash: string, e?: MouseEvent) {
    const list = visibleCommits
    if (e && (isMac ? e.metaKey : e.ctrlKey)) {
      // ⌘/Strg-click: add or remove a commit
      const set = new Set(multi.length ? multi : selCommit ? [selCommit] : [])
      if (set.has(hash)) set.delete(hash)
      else set.add(hash)
      multi = list.filter((c) => set.has(c.hash)).map((c) => c.hash)
      if (multi.length < 2) {
        selCommit = multi[0] ?? hash
        multi = []
      }
      tab = 'commit'
      file = null
      fileView = null
      return
    }
    if (e?.shiftKey && selCommit) {
      // Shift-click: everything between the selected and the clicked commit
      const a = list.findIndex((c) => c.hash === selCommit)
      const b = list.findIndex((c) => c.hash === hash)
      if (a !== -1 && b !== -1 && a !== b) {
        multi = list.slice(Math.min(a, b), Math.max(a, b) + 1).map((c) => c.hash)
        tab = 'commit'
        file = null
        fileView = null
        return
      }
    }
    multi = []
    selCommit = hash
    tab = 'commit'
    file = null
    fileView = null
    compareSpec = null
    stashView = null
  }

  /** The commits the history shows right now (search applied). */
  const visibleCommits = $derived(
    searchMode !== 'text' && pickaxeHits ? pickaxeHits : filter.trim() && searchMode === 'text' ? commits.filter((c) => matchesCommit(c, filter)) : commits
  )
  const multiSet = $derived(new Set(multi))
  const multiCommits = $derived.by(() => {
    if (multi.length < 2) return []
    const by = new Map(commits.concat(pickaxeHits ?? []).map((c) => [c.hash, c]))
    const order = multiRange?.sorted ?? [...multi].reverse()
    return order.map((h) => by.get(h)).filter((c): c is Commit => !!c)
  })

  // Several commits selected: put them in history order and load the files changed across them
  $effect(() => {
    const list = multi
    multiFiles = null
    multiError = null
    multiRange = null
    if (list.length < 2) return
    let live = true
    ;(async () => {
      const sorted = await unwrap(api.sortCommits(list))
      const from = `${sorted[0]}^`
      const to = sorted[sorted.length - 1]
      if (!live) return
      multiRange = { from, to, sorted }
      const files = await unwrap(api.rangeFiles(from, to))
      if (live) multiFiles = files
    })().catch((e) => live && (multiError = (e as Error).message))
    return () => (live = false)
  })

  /** Selection is the newest run of commits on the current branch: can be squashed. */
  let canSquash = $state(false)
  $effect(() => {
    const r = multiRange
    canSquash = false
    if (!r || !current || rewriting) return
    let live = true
    unwrap(api.rebasePlan(r.sorted[0]))
      .then((plan) => {
        if (!live) return
        const hashes = plan.map((c) => c.hash)
        canSquash = r.sorted.every((h, i) => hashes[i] === h)
      })
      .catch(() => {})
    return () => (live = false)
  })

  function selectRangeFile(f: FileChange) {
    const r = multiRange
    if (!r) return
    file = { key: { kind: 'range', from: r.from, to: r.to, path: f.path }, src: { kind: 'range', from: r.from, to: r.to, path: f.path } }
  }

  const pickMany = () => {
    const r = multiRange
    if (!r) return
    run('Cherry-Pick…', () => unwrap(api.cherryPickMany(r.sorted)), `${r.sorted.length} Commits übernommen`)
  }
  async function revertMany() {
    const r = multiRange
    if (!r) return
    const ok = await api.confirm(`${r.sorted.length} Commits revertieren?`, 'Für jeden Commit entsteht ein Revert-Commit, der neueste zuerst.', 'Revertieren')
    if (ok) run('Revert…', () => unwrap(api.revertMany([...r.sorted].reverse())), `${r.sorted.length} Commits revertiert`)
  }
  function squashMany() {
    const r = multiRange
    if (!r || !current) return
    const first = multiCommits[0]
    prompt = {
      title: `${r.sorted.length} Commits zusammenfassen`,
      hint: 'Die Commits werden zu einem einzigen zusammengefasst. „Rückgängig“ stellt sie wieder her.',
      placeholder: 'Commit-Nachricht',
      initial: first?.subject ?? '',
      okLabel: 'Zusammenfassen',
      onSubmit: async (message) => {
        if (!message) return
        const plan = await unwrap(api.rebasePlan(r.sorted[0])).catch((e) => (toast((e as Error).message), null))
        if (!plan) return
        const inSel = new Set(r.sorted)
        const steps: RebaseStep[] = plan.map((c, i) =>
          i === 0 ? { hash: c.hash, action: 'reword', message } : { hash: c.hash, action: inSel.has(c.hash) ? 'fixup' : 'pick' }
        )
        multi = []
        doRebase(r.sorted[0], steps)
      },
    }
  }

  /** From the file history: what a commit changed in that file. */
  function showFileInCommit(hash: string, path: string) {
    selCommit = hash
    tab = 'commit'
    fileView = null
    file = { key: { kind: 'commit', hash, path }, src: { kind: 'commit', hash, path } }
    scrollTo = { hash, n: (scrollTo?.n ?? 0) + 1 }
  }

  // ---- Zeitmaschine (reflog) ----
  const reflogActions = {
    load: () => unwrap(api.reflog()),
    onRestore: (b: DeletedBranch) => {
      reflogOpen = false
      run('Branch…', () => unwrap(api.createBranch(b.name, false, b.hash)), `Branch ${b.name} wiederhergestellt`)
    },
    onBranch: (e: ReflogEntry) => {
      reflogOpen = false
      prompt = {
        title: `Branch auf ${e.hash.slice(0, 7)} erstellen`,
        placeholder: 'z. B. rettung/alter-stand',
        okLabel: 'Erstellen',
        checkbox: 'Direkt auschecken',
        onSubmit: (name, co) => run('Branch…', () => unwrap(api.createBranch(name, co, e.hash)), `Branch ${name} erstellt`),
      }
    },
    onCheckout: (e: ReflogEntry) => {
      reflogOpen = false
      run('Checkout…', () => unwrap(api.checkoutCommit(e.hash)), `${e.hash.slice(0, 7)} ausgecheckt`)
    },
    onReset: async (e: ReflogEntry) => {
      const target = current ? `„${current}“` : 'HEAD'
      const ok = await api.confirm(
        `${target} auf ${e.hash.slice(0, 7)} zurücksetzen?`,
        'Nicht committete Änderungen gehen verloren (reset --hard). Mit „Rückgängig“ lässt sich der Branch zurückholen.',
        'Zurücksetzen'
      )
      if (!ok) return
      reflogOpen = false
      run('Reset…', () => unwrap(api.reset(e.hash, 'hard')), `Auf ${e.hash.slice(0, 7)} zurückgesetzt`)
    },
    onShow: (hash: string) => {
      reflogOpen = false
      selectAndShow(hash)
    },
  }

  function selectAndShow(hash: string) {
    onSelectCommit(hash)
    scrollTo = { hash, n: (scrollTo?.n ?? 0) + 1 }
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
    fileView = null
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
    const ok = await run('Übernehme…', () => unwrap(api.applyPatch(patch, mode)))
    // Staging lines of a new file makes git track it: the rest is now a normal unstaged change.
    if (ok && file?.src.kind === 'working' && file.src.untracked) file = { ...file, src: { ...file.src, untracked: false } }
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

  /** Handles "no API key" answers; returns true if the call can go on. */
  function keyOk(r: object | { needKey: true; invalid: boolean }): boolean {
    if (!('needKey' in r)) return true
    const invalid = !!(r as { invalid?: boolean }).invalid
    askAiKey(invalid)
    toast(invalid ? 'Der API-Schlüssel wurde abgelehnt.' : 'Für KI-Funktionen wird ein Anthropic-API-Schlüssel benötigt.')
    return false
  }

  async function aiSplit() {
    if (splitting) return
    splitting = true
    try {
      const r = await unwrap(api.aiSplit())
      if (keyOk(r) && 'commits' in r) split = r
    } catch (e) {
      toast((e as Error).message)
    } finally {
      splitting = false
    }
  }

  const applySplit = (commits: SplitCommit[]) =>
    run('Commits…', () => unwrap(api.applySplit(commits)), commits.length === 1 ? 'Commit erstellt' : `${commits.length} Commits erstellt`)

  async function aiConflict(path: string): Promise<string | null> {
    try {
      const r = await unwrap(api.aiResolveConflict(path))
      return keyOk(r) && 'text' in r ? r.text : null
    } catch (e) {
      toast((e as Error).message)
      return null
    }
  }

  async function aiSummarize(spec: SummarySpec, title: string) {
    busy = 'Claude fasst zusammen…'
    try {
      const r = await unwrap(api.aiSummarize(spec))
      if (keyOk(r) && 'text' in r)
        textOut = { title, text: r.text, hint: r.truncated ? 'Großer Diff – Claude hat nur einen Teil davon gesehen, dazu alle Commit-Nachrichten.' : 'Von Claude geschrieben – vor dem Verwenden prüfen.' }
    } catch (e) {
      toast((e as Error).message)
    } finally {
      busy = null
    }
  }

  // ---- interactive rebase -----------------------------------------------------------

  async function startRebase(c: Commit) {
    if (!current) return toast('Interaktiver Rebase braucht einen ausgecheckten Branch.')
    try {
      const list = await unwrap(api.rebasePlan(c.hash))
      if (list.length === 0) return toast('Keine Commits zum Umsortieren.')
      rebase = { from: c.hash, branch: current, commits: list }
    } catch (e) {
      toast((e as Error).message)
    }
  }

  const doRebase = (from: string, steps: RebaseStep[]) =>
    run('Rebase…', () => unwrap(api.interactiveRebase(from, steps)), 'Rebase abgeschlossen')

  // ---- worktrees, GitHub ---------------------------------------------------------------

  function addWorktree(branch?: string) {
    if (!repo) return
    const parent = repo.path.replace(/[\\/][^\\/]+$/, '')
    const exists = (b: string) => localSet.has(b)
    prompt = {
      title: branch ? `„${branch}“ als Worktree auschecken` : 'Neuer Worktree',
      hint: branch
        ? 'Ein zweiter Ordner mit diesem Branch – gleichzeitig mit dem aktuellen bearbeitbar.'
        : 'Name eines bestehenden oder neuen Branches. Der Ordner entsteht neben dem Repository.',
      placeholder: 'z. B. feature/neues-feature',
      initial: branch ?? '',
      okLabel: 'Worktree anlegen',
      onSubmit: (name) => {
        const b = name.trim()
        if (!b) return
        const path = `${parent}/${repo!.name}-${b.replace(/[^\w.-]+/g, '-')}`
        run('Worktree…', async () => {
          await unwrap(api.addWorktree(path, b, !exists(b)))
          await openRepo(() => unwrap(api.open(path)))
        }, `Worktree ${b} angelegt`)
      },
    }
  }

  function worktreeMenu(w: Worktree, e: MouseEvent) {
    const items: MenuItem[] = [{ label: 'Pfad kopieren', action: () => copy(w.path, 'Pfad') }]
    if (!w.current) {
      items.unshift({ label: 'Als Tab öffnen', action: () => openRepo(() => unwrap(api.open(w.path))) }, { sep: true })
      items.push(
        { sep: true },
        {
          label: 'Worktree entfernen…',
          danger: true,
          disabled: w.locked,
          action: async () => {
            const ok = await api.confirm(`Worktree „${w.path}“ entfernen?`, 'Der Ordner wird gelöscht. Nur möglich ohne uncommittete Änderungen; der Branch bleibt.', 'Entfernen')
            if (!ok) return
            const open = tabsInfo.tabs.find((t) => t.path === w.path)
            if (open) await closeTab(open.path)
            run('Entferne…', () => unwrap(api.removeWorktree(w.path)), 'Worktree entfernt')
          },
        }
      )
    }
    openMenu(e, items)
  }

  const openUrl = (url: string) => run('Öffne…', () => unwrap(api.openUrl(url)))

  function pullMenu(pr: PullRequest, e: MouseEvent) {
    const remoteName = refs.branches.find((b) => b.remote && b.name.endsWith('/' + pr.branch))
    openMenu(e, [
      { heading: `#${pr.number} ${pr.branch} → ${pr.base}` },
      { label: 'Auf GitHub öffnen', action: () => openUrl(pr.url) },
      ...(remoteName ? [{ label: 'Branch auschecken', action: () => checkout(remoteName) }] : []),
      { label: 'Link kopieren', action: () => copy(pr.url, 'Link') },
    ])
  }

  // ---- network actions with progress ---------------------------------------------

  const initRepo = () => openRepo(() => unwrap(api.initDialog()))
  const fetchNow = () => run('Fetch…', async () => (await unwrap(api.fetch()), loadGithub()), 'Fetch abgeschlossen')
  const PULL_LABEL = { ff: 'Pull', rebase: 'Pull mit Rebase', merge: 'Pull mit Merge' } as const
  const pullNow = (mode: PullMode = prefs.pullMode) => run(`${PULL_LABEL[mode]}…`, () => unwrap(api.pull(mode)), `${PULL_LABEL[mode]} abgeschlossen`)
  const pushNow = () => run('Push…', async () => (await unwrap(api.push()), loadGithub()), 'Push abgeschlossen')
  async function forcePush() {
    const ok = await api.confirm(
      `„${current ?? 'HEAD'}“ auf dem Remote überschreiben?`,
      'Force-Push mit Lease: Der Remote-Branch wird durch deinen ersetzt – aber nur, wenn dort seit deinem letzten Fetch niemand etwas gepusht hat. So gehen keine fremden Commits verloren.',
      'Überschreiben'
    )
    if (ok) run('Force-Push…', async () => (await unwrap(api.push(true)), loadGithub()), 'Force-Push abgeschlossen')
  }
  const pushTags = (name: string | null) => run('Push…', () => unwrap(api.pushTags(name)), name ? `Tag ${name} gepusht` : 'Alle Tags gepusht')

  function pullMenu2(e: MouseEvent) {
    openMenu(e, [
      { heading: 'Pull' },
      { label: 'Nur Fast-Forward', action: () => pullNow('ff') },
      { label: 'Mit Rebase (lokale Commits obendrauf)', action: () => pullNow('rebase') },
      { label: 'Mit Merge (Merge-Commit)', action: () => pullNow('merge') },
      { sep: true },
      { label: 'Standard in den Einstellungen festlegen…', action: () => (settings = 'general') },
    ])
  }
  function pushMenu(e: MouseEvent) {
    openMenu(e, [
      { label: 'Push', action: pushNow },
      { label: 'Force-Push (mit Lease)…', disabled: !current, action: forcePush },
      { sep: true },
      { label: 'Alle Tags pushen', disabled: refs.tags.length === 0, action: () => pushTags(null) },
      { sep: true },
      { label: '🔍 KI-Review der ungepushten Commits', action: () => reviewNow('unpushed') },
    ])
  }

  // ---- open in editor, terminal, file manager ------------------------------------------

  const FOLDER_APP = isMac ? 'Finder' : api.platform === 'win32' ? 'Explorer' : 'Dateimanager'
  const openEditor = (path?: string) => run('Öffne…', () => unwrap(api.openInEditor(path)))
  const openTerminal = () => run('Öffne…', () => unwrap(api.openTerminal()))
  const showFolder = (path?: string) => run('Öffne…', () => unwrap(api.showInFolder(path)))

  function tabMenu(t: RepoInfo, e: MouseEvent) {
    const isActive = t.path === repo?.path
    openMenu(e, [
      ...(isActive
        ? [
            { label: 'Im Editor öffnen', action: () => openEditor() },
            { label: 'Terminal hier öffnen', action: openTerminal },
            { label: `Im ${FOLDER_APP} zeigen`, action: () => showFolder() },
            { sep: true } as MenuItem,
          ]
        : [{ label: 'Wechseln', action: () => switchTab(t.path) }, { sep: true } as MenuItem]),
      { label: 'Pfad kopieren', action: () => copy(t.path, 'Pfad') },
      { label: 'Tab schließen', action: () => closeTab(t.path) },
    ])
  }

  // ---- .gitignore and LFS for new files ---------------------------------------------------

  function ignoreItems(path: string): MenuItem[] {
    const name = path.split('/').pop() ?? path
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
    const ext = /\.[^./]+$/.exec(name)?.[0]
    const ign = (pattern: string) => run('Ignoriere…', () => unwrap(api.ignore(pattern)), `„${pattern}“ in .gitignore eingetragen`)
    const items: MenuItem[] = [{ heading: 'Zu .gitignore hinzufügen' }, { label: `Diese Datei (/${path})`, action: () => ign(`/${path}`) }]
    if (ext) items.push({ label: `Alle *${ext}-Dateien`, action: () => ign(`*${ext}`) })
    if (dir) items.push({ label: `Ordner ${dir}`, action: () => ign(`/${dir}`) })
    if (lfs?.installed && ext)
      items.push({ sep: true }, { label: `*${ext} mit Git LFS verfolgen`, action: () => run('LFS…', () => unwrap(api.lfsTrack(`*${ext}`)), `*${ext} wird mit LFS verfolgt`) })
    return items
  }

  // ---- bisect ------------------------------------------------------------------------------

  const bisect = $derived(status?.bisect ?? null)
  const bisectStart = (bad: string, good?: string) =>
    run('Bisect…', () => unwrap(api.bisectStart(bad, good)), good ? 'Bisect gestartet – teste den ausgecheckten Commit' : 'Bisect gestartet – markiere jetzt einen guten Commit')
  const MARK = { good: 'gut', bad: 'schlecht', skip: 'übersprungen' } as const
  const bisectMark = (what: 'good' | 'bad' | 'skip', hash?: string) =>
    run('Bisect…', () => unwrap(api.bisectMark(what, hash)), `${hash ? hash.slice(0, 7) : 'Commit'} als ${MARK[what]} markiert`)
  const bisectReset = () => run('Bisect…', () => unwrap(api.bisectReset()), 'Bisect beendet')
  const bisectCount = $derived(bisect ? bisect.candidates.filter((c) => !bisect.skipped.includes(c)).length : 0)

  // ---- code search (pickaxe) -------------------------------------------------------------

  $effect(() => {
    const mode = searchMode
    const term = filter.trim()
    const all = allBranches
    tick
    if (mode === 'text' || term.length < 2) {
      pickaxeHits = null
      pickaxeBusy = false
      return
    }
    let live = true
    pickaxeBusy = true
    const t = setTimeout(() => {
      unwrap(api.pickaxe(term, mode, all))
        .then((hits) => live && (pickaxeHits = hits))
        .catch((e) => live && (toast((e as Error).message), (pickaxeHits = [])))
        .finally(() => live && (pickaxeBusy = false))
    }, 400)
    return () => {
      live = false
      clearTimeout(t)
    }
  })

  // ---- signatures for the rows in view -----------------------------------------------------

  const sigPending = new Set<string>()
  function loadSignatures(hashes: string[]) {
    const missing = hashes.filter((h) => !(h in sigs) && !sigPending.has(h))
    if (missing.length === 0) return
    for (const h of missing) sigPending.add(h)
    unwrap(api.signatures(missing))
      .then((m) => (sigs = { ...sigs, ...m }))
      .catch(() => {})
      .finally(() => missing.forEach((h) => sigPending.delete(h)))
  }
  $effect(() => {
    repo
    sigs = {}
  })

  // ---- AI review and explanations ------------------------------------------------------------

  async function reviewNow(kind: 'staged' | 'unpushed') {
    if (reviewing) return
    reviewing = true
    try {
      const r = await unwrap(api.aiReview(kind))
      if ('needKey' in r) {
        keyOk(r)
        if (r.findings?.length) {
          reviewResult = { summary: 'Ohne API-Schlüssel nur die lokale Prüfung auf Secrets.', findings: r.findings, scope: { kind: 'staged' }, truncated: false }
          setTab('changes')
        }
        return
      }
      reviewResult = r
      activeFinding = null
      if (!showRight) toggleRight()
      setTab('changes')
      if (r.findings.length === 0) toast('KI-Review: nichts gefunden', true)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      reviewing = false
    }
  }

  function openFinding(f: ReviewFinding) {
    const r = reviewResult
    if (!r) return
    activeFinding = f
    if (r.scope.kind === 'staged') {
      conflict = null
      fileView = null
      file = { key: { kind: 'working', staged: true, path: f.path }, src: { kind: 'working', path: f.path, staged: true, untracked: false } }
    } else if (r.scope.from && r.scope.to) {
      fileView = null
      file = { key: { kind: 'range', from: r.scope.from, to: r.scope.to, path: f.path }, src: { kind: 'range', from: r.scope.from, to: r.scope.to, path: f.path } }
    }
    focusLine = f.line ? { line: f.line, n: (focusLine?.n ?? 0) + 1 } : null
  }

  async function explainNow(spec: ExplainSpec, title: string) {
    busy = 'Claude erklärt…'
    try {
      const r = await unwrap(api.aiExplain(spec))
      if (keyOk(r) && 'text' in r) textOut = { title, text: r.text, hint: 'Von Claude geschrieben, aus Commit, Diff und Pull Request – vor dem Verwenden prüfen.' }
    } catch (e) {
      toast((e as Error).message)
    } finally {
      busy = null
    }
  }

  const explainLine = (l: BlameLine, rev: string | null, path: string) =>
    explainNow({ kind: 'line', path, line: l.line, hash: l.hash, ...(rev ? { rev } : {}) }, `Was ist hier passiert? ${path.split('/').pop()}:${l.line}`)

  function blameLineMenu(l: BlameLine, rev: string | null, path: string, e: MouseEvent) {
    const zero = /^0+$/.test(l.hash)
    openMenu(e, [
      { heading: zero ? 'Noch nicht committet' : `${l.hash.slice(0, 7)} · ${l.author}` },
      { label: '✨ Was ist hier passiert?', disabled: zero, action: () => explainLine(l, rev, path) },
      { label: 'Commit im Verlauf zeigen', disabled: zero, action: () => selectAndShow(l.hash) },
      { label: 'SHA kopieren', disabled: zero, action: () => copy(l.hash, 'SHA') },
      { label: 'Zeile kopieren', action: () => copy(l.text, 'Zeile') },
    ])
  }

  // ---- pull requests ----------------------------------------------------------------------------

  const prBases = $derived.by(() => {
    const names = new Set<string>()
    if (gh?.defaultBranch) names.add(gh.defaultBranch)
    for (const b of refs.branches) if (b.remote && b.name.startsWith('origin/')) names.add(b.name.slice(7))
    if (current) names.delete(current)
    return [...names]
  })
  const canCreatePr = $derived(!!gh && !!current && !gh.current && current !== gh.defaultBranch && prBases.length > 0)

  async function generatePr(): Promise<{ title: string; body: string } | null> {
    if (!current) return null
    try {
      const r = await unwrap(api.aiSummarize({ kind: 'branch', branch: current }))
      if (!keyOk(r) || !('text' in r)) return null
      const m = /^#\s+(.+)\n+([\s\S]*)$/.exec(r.text.trim())
      return m ? { title: m[1].trim(), body: m[2].trim() } : { title: '', body: r.text }
    } catch (e) {
      toast((e as Error).message)
      return null
    }
  }

  async function submitPr(pr: NewPullRequest): Promise<boolean> {
    busy = 'Pull Request…'
    try {
      const created = await unwrap(api.createPullRequest(pr))
      toast(`Pull Request #${created.number} erstellt`, true, { actions: [{ label: 'Auf GitHub öffnen', run: () => openUrl(created.url) }] })
      loadGithub()
      return true
    } catch (e) {
      showError(e)
      return false
    } finally {
      busy = null
      refresh()
    }
  }

  function mergeWith(branch: string, mode: MergeMode = 'default') {
    const okMsg =
      mode === 'squash'
        ? `${branch} als Squash-Merge gestaged – jetzt committen`
        : mode === 'no-ff'
          ? `${branch} mit Merge-Commit gemergt`
          : `${branch} gemergt`
    return run('Merge…', () => unwrap(api.merge(branch, mode)), okMsg)
  }

  // ---- stash helpers ---------------------------------------------------------------

  function stashStagedOnly() {
    prompt = {
      title: 'Nur gestagte Änderungen stashen',
      placeholder: 'Nachricht (optional)',
      okLabel: 'Stash',
      allowEmpty: true,
      onSubmit: (msg) => run('Stash…', () => unwrap(api.stash(msg, { stagedOnly: true })), 'Gestagte Änderungen gestasht'),
    }
  }

  function openStashView(index: number) {
    file = null
    conflict = null
    fileView = null
    compareSpec = null
    stashView = index
  }

  function stashBranchPrompt(index: number) {
    prompt = {
      title: `Branch aus Stash ${index} erstellen`,
      placeholder: 'z. B. feature/aus-stash',
      okLabel: 'Branch erstellen',
      onSubmit: (name) => run('Stash Branch…', () => unwrap(api.stashBranch(index, name)), `Branch ${name} aus Stash erstellt`),
    }
  }

  function stashMenu(index: number, message: string, e: MouseEvent) {
    openMenu(e, [
      { heading: `stash@{${index}} · ${message.slice(0, 40)}` },
      { label: 'Vorschau öffnen', action: () => openStashView(index) },
      { sep: true },
      { label: 'Anwenden (behalten)', action: () => run('Stash…', () => unwrap(api.stashApply(index, false)), 'Stash angewendet') },
      { label: 'Anwenden & entfernen (Pop)', action: () => run('Stash…', () => unwrap(api.stashApply(index, true)), 'Stash angewendet und entfernt') },
      { label: 'Neuen Branch aus Stash erstellen…', action: () => stashBranchPrompt(index) },
      { sep: true },
      { label: 'Verwerfen…', danger: true, action: () => dropStash(index) },
    ])
  }

  // ---- compare, restore, patches, remotes ----------------------------------

  const shortRef = (r: string) => (/^[0-9a-f]{40}$/i.test(r) ? r.slice(0, 7) : r)

  function openCompare(from: string, to: string, threeDot = false) {
    file = null
    conflict = null
    fileView = null
    stashView = null
    compareSpec = { from, to, threeDot }
  }

  async function restoreFileFrom(ref: string, path: string) {
    const ok = await api.confirm(
      `„${path}“ aus ${shortRef(ref)} wiederherstellen?`,
      'Überschreibt die aktuelle Datei im Arbeitsverzeichnis und staged die Änderung.',
      'Wiederherstellen'
    )
    if (ok) run('Wiederherstellen…', () => unwrap(api.restoreFileFrom(ref, path)), `${path} wiederhergestellt`)
  }

  async function exportPatch(hash: string) {
    await run('Patch exportieren…', async () => {
      const saved = await unwrap(api.exportPatchDialog(hash))
      if (saved) toast(`Patch gespeichert: ${saved.split(/[\\/]/).pop()}`, true)
    })
  }

  async function applyPatchFile(asCommit: boolean) {
    await run(asCommit ? 'Patch importieren (am)…' : 'Patch anwenden…', async () => {
      const p = await unwrap(api.applyPatchFileDialog(asCommit))
      if (p) toast(asCommit ? 'Patch als Commit importiert' : 'Patch auf Arbeitsverzeichnis angewendet', true)
    })
  }

  function remoteMenu(name: string, e: MouseEvent) {
    openMenu(e, [
      { heading: `Remote „${name}“` },
      { label: 'Fetch', action: fetchNow },
      { label: 'Remotes verwalten…', action: () => (configOpen = true) },
      { sep: true },
      {
        label: 'Remote entfernen…',
        danger: true,
        action: async () => {
          const ok = await api.confirm(`Remote „${name}“ entfernen?`, 'Die Remote-Konfiguration wird aus .git/config entfernt.', 'Entfernen')
          if (ok) run('Remote…', () => unwrap(api.remoteRemove(name)), `Remote ${name} entfernt`)
        },
      },
    ])
  }

  // ---- command palette --------------------------------------------------------------

  const commands = $derived.by((): Command[] => {
    const A = 'Aktion'
    const list: Command[] = [
      { group: A, label: 'Repository öffnen…', run: () => openRepo(() => unwrap(api.openDialog())) },
      { group: A, label: 'Neues Repository initialisieren (git init)…', run: initRepo },
      { group: A, label: 'Repository klonen…', run: clone },
      { group: A, label: 'Neuer Tab (Startseite)', run: newTab },
    ]
    if (repo) {
      list.push(
        { group: A, label: showLeft ? 'Linkes Panel ausblenden' : 'Linkes Panel einblenden', hint: isMac ? '⌘B' : 'Strg+B', run: toggleLeft },
        { group: A, label: showRight ? 'Rechtes Panel ausblenden' : 'Rechtes Panel einblenden', hint: isMac ? '⌥⌘B' : 'Strg+Alt+B', run: toggleRight },
        { group: A, label: 'Fetch', hint: 'alle Remotes', run: fetchNow },
        { group: A, label: 'Pull', hint: PULL_LABEL[prefs.pullMode], run: () => pullNow() },
        { group: A, label: 'Pull mit Rebase', run: () => pullNow('rebase') },
        { group: A, label: 'Pull mit Merge', run: () => pullNow('merge') },
        { group: A, label: 'Push', run: pushNow },
        { group: A, label: 'Force-Push (mit Lease)…', run: forcePush },
        { group: A, label: 'Alle Tags pushen', run: () => pushTags(null) },
        { group: A, label: 'Im Editor öffnen', hint: repo.name, run: () => openEditor() },
        { group: A, label: 'Terminal öffnen', hint: repo.name, run: openTerminal },
        { group: A, label: `Im ${FOLDER_APP} zeigen`, hint: repo.name, run: () => showFolder() },
        { group: A, label: 'KI-Review der gestagten Änderungen', run: () => reviewNow('staged') },
        { group: A, label: 'KI-Review der ungepushten Commits', hint: 'vor dem Push', run: () => reviewNow('unpushed') },
        { group: A, label: searchMode === 'text' ? 'Code-Suche: wann kam ein Text rein oder raus?' : 'Normale Suche', hint: 'git log -S', run: () => (searchMode = searchMode === 'text' ? 'string' : 'text') },
        { group: A, label: 'Neuer Branch…', run: newBranch },
        { group: A, label: 'Änderungen stashen…', run: stash },
        { group: A, label: 'Nur gestagte Änderungen stashen…', run: stashStagedOnly },
        { group: A, label: 'Einstellungen…', hint: isMac ? '⌘,' : 'Strg+,', run: () => (settings = 'general') },
        { group: A, label: 'Repository-Einstellungen & Remotes…', hint: 'Autor, Signierung, Remotes', run: () => (configOpen = true) },
        { group: A, label: 'Zeitmaschine (Reflog)', hint: 'verlorene Commits und gelöschte Branches', run: () => (reflogOpen = true) },
        { group: A, label: 'Patch-Datei anwenden (git apply)…', run: () => applyPatchFile(false) },
        { group: A, label: 'Patch-Datei als Commit importieren (git am)…', run: () => applyPatchFile(true) },
        { group: A, label: 'Rückgängig', hint: status?.undo ?? 'nichts', run: () => status?.undo && undo() },
        { group: A, label: 'Änderungen in Commits aufteilen (KI)', run: aiSplit },
        { group: A, label: 'Änderungen anzeigen', run: () => setTab('changes') },
        { group: A, label: 'Neuer Worktree…', run: () => addWorktree() },
        { group: A, label: autoFetch ? 'Automatischen Fetch ausschalten' : 'Automatischen Fetch einschalten', run: toggleAutoFetch },
        { group: A, label: `Tab schließen: ${repo.name}`, run: () => closeTab(repo!.path) },
      )
      if (status?.bisect) {
        list.push(
          { group: A, label: 'Bisect: Aktuellen Commit als gut markieren', run: () => bisectMark('good') },
          { group: A, label: 'Bisect: Aktuellen Commit als schlecht markieren', run: () => bisectMark('bad') },
          { group: A, label: 'Bisect: Überspringen', run: () => bisectMark('skip') },
          { group: A, label: 'Bisect beenden (reset)', run: bisectReset },
        )
      }
      if (submodules.length) list.push({ group: A, label: 'Submodule aktualisieren', run: updateSubmodules })
      if (lfs?.installed && lfs.patterns.length) list.push({ group: A, label: 'LFS-Dateien laden', hint: 'git lfs pull', run: lfsPull })
      if (bisect) {
        list.push(
          { group: 'Bisect', label: 'Aktuellen Commit als gut markieren', run: () => bisectMark('good') },
          { group: 'Bisect', label: 'Aktuellen Commit als schlecht markieren', run: () => bisectMark('bad') },
          { group: 'Bisect', label: 'Aktuellen Commit überspringen', run: () => bisectMark('skip') },
          { group: 'Bisect', label: 'Bisect beenden', run: bisectReset },
        )
      } else list.push({ group: A, label: 'Bisect starten: HEAD ist schlecht', hint: 'Fehlersuche', run: () => bisectStart('HEAD') })
      if (current && commits.length) list.push({ group: A, label: `Branch „${current}“ zusammenfassen (KI)`, run: () => aiSummarize({ kind: 'branch', branch: current! }, `Zusammenfassung: ${current}`) })
      if (gh) {
        list.push({ group: A, label: 'Repository auf GitHub öffnen', run: () => openUrl(gh!.url) })
        if (gh.current) list.push({ group: A, label: `Pull Request #${gh.current.number} öffnen`, run: () => openUrl(gh!.current!.url) })
        if (canCreatePr) list.push({ group: A, label: 'Pull Request erstellen…', run: () => (prOpen = true) })
        list.push({ group: A, label: 'GitHub-Token festlegen…', run: () => (settings = 'github') })
      }
    }
    list.push(
      { group: A, label: 'Erscheinungsbild: System', run: () => setTheme('system') },
      { group: A, label: 'Erscheinungsbild: Hell', run: () => setTheme('light') },
      { group: A, label: 'Erscheinungsbild: Dunkel', run: () => setTheme('dark') },
      { group: A, label: 'Anthropic-API-Schlüssel festlegen…', run: () => askAiKey(false) },
    )
    for (const t of tabsInfo.tabs) if (t.path !== repo?.path) list.push({ group: 'Tab', label: t.name, hint: t.path, run: () => switchTab(t.path) })
    for (const p of recent) if (!tabsInfo.tabs.some((t) => t.path === p)) list.push({ group: 'Zuletzt', label: p.split(/[\\/]/).pop() ?? p, hint: p, run: () => openRepo(() => unwrap(api.open(p))) })
    for (const b of refs.branches) if (!b.current) list.push({ group: b.remote ? 'Remote' : 'Branch', label: b.name, hint: 'auschecken', run: () => checkout(b) })
    for (const t of refs.tags) list.push({ group: 'Tag', label: t, hint: 'springen', run: () => jump(t) })
    for (const c of commits.slice(0, 2000)) list.push({ group: 'Commit', label: c.subject, hint: `${c.hash.slice(0, 7)} · ${c.author}`, run: () => selectAndShow(c.hash) })
    if (status) for (const f of [...status.unstaged, ...status.staged]) list.push({ group: 'Datei', label: f.path, hint: 'Historie', run: () => openFileView(f.path, 'history') })
    return list
  })

  const updateSubmodules = () => run('Submodule…', () => unwrap(api.updateSubmodules()), 'Submodule aktualisiert')
  const lfsPull = () => run('LFS…', () => unwrap(api.lfsPull()), 'LFS-Dateien geladen')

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
        'Alle nicht committeten Änderungen gehen verloren. Commits danach lassen sich mit „Rückgängig“ oder Reflog zurückholen.',
        'Zurücksetzen'
      )
      if (!ok) return
    }
    run('Reset…', () => unwrap(api.reset(c.hash, mode)), `${target} auf ${c.hash.slice(0, 7)} zurückgesetzt`)
  }

  function commitMenu(c: Commit, e: MouseEvent) {
    if (multi.length > 1 && multi.includes(c.hash)) {
      openMenu(e, [
        { heading: `${multi.length} Commits` },
        { label: `Alle in „${current ?? 'HEAD'}“ cherry-picken`, disabled: rewriting || !multiRange, action: pickMany },
        { label: 'Alle revertieren…', disabled: rewriting || !multiRange, action: revertMany },
        { label: 'Zusammenfassen…', disabled: rewriting || !canSquash, action: squashMany },
        { sep: true },
        { label: 'SHAs kopieren', action: () => copy((multiRange?.sorted ?? multi).join('\n'), 'SHAs') },
        { label: 'Auswahl aufheben', action: () => (multi = []) },
      ])
      return
    }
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
            ...(hasRemote ? { checkbox: 'Direkt pushen', checkboxDefault: false } : {}),
            onSubmit: (name, push) =>
              name &&
              run('Tag…', async () => {
                await unwrap(api.createTag(name, c.hash, ''))
                if (hasRemote && push) await unwrap(api.pushTags(name))
              }, hasRemote && push ? `Tag ${name} erstellt und gepusht` : `Tag ${name} erstellt`),
          }),
      },
      { sep: true },
      { label: `Cherry-Pick in „${target}“`, disabled: rewriting, action: () => run('Cherry-Pick…', () => unwrap(api.cherryPick(c.hash)), `${short} übernommen`) },
      { label: 'Commit revertieren', disabled: rewriting, action: () => run('Revert…', () => unwrap(api.revert(c.hash)), `${short} revertiert`) },
      { label: `Interaktiv rebasen ab hier…`, disabled: rewriting || !current, action: () => startRebase(c) },
      { sep: true },
      { label: 'Für Vergleich merken', action: () => ((compareMark = c.hash), toast(`${short} für Vergleich gemerkt`, true)) },
      ...(compareMark && compareMark !== c.hash
        ? [{ label: `Vergleichen mit ${shortRef(compareMark)}`, action: () => openCompare(compareMark!, c.hash, false) }]
        : []),
      ...(current ? [{ label: `Mit „${current}“ vergleichen`, action: () => openCompare(c.hash, 'HEAD', false) }] : []),
      { sep: true },
      { heading: `„${target}“ hierher zurücksetzen` },
      { label: 'Soft – Änderungen bleiben gestaged', disabled: rewriting, action: () => resetTo(c, 'soft') },
      { label: 'Mixed – Änderungen bleiben im Arbeitsverzeichnis', disabled: rewriting, action: () => resetTo(c, 'mixed') },
      { label: 'Hard – Änderungen verwerfen…', danger: true, disabled: rewriting, action: () => resetTo(c, 'hard') },
      { sep: true },
      { label: 'Als .patch exportieren…', action: () => exportPatch(c.hash) },
      { label: 'SHA kopieren', action: () => copy(c.hash, 'SHA') },
      { label: 'Nachricht kopieren', action: () => copy(c.subject, 'Nachricht') },
      { sep: true },
      { label: '✨ Was ist hier passiert?', action: () => explainNow({ kind: 'commit', hash: c.hash }, `Was ist in ${short} passiert?`) },
      { label: '✨ Änderungen seit hier zusammenfassen', action: () => aiSummarize({ kind: 'since', from: c.hash }, `Zusammenfassung seit ${short}`) },
      { sep: true },
      ...(bisect
        ? [
            { heading: 'Bisect' },
            { label: 'Als gut markieren (Fehler noch nicht da)', action: () => bisectMark('good', c.hash) },
            { label: 'Als schlecht markieren (Fehler da)', action: () => bisectMark('bad', c.hash) },
            { label: 'Überspringen (nicht testbar)', action: () => bisectMark('skip', c.hash) },
          ]
        : [
            { heading: 'Fehlersuche (Bisect)' },
            { label: 'Hier ist der Fehler – Bisect starten', disabled: rewriting, action: () => bisectStart(c.hash) },
            { label: 'Hier war noch alles gut – Bisect bis HEAD starten', disabled: rewriting || !!c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> ')), action: () => bisectStart('HEAD', c.hash) },
          ]),
      ...(gh ? [{ label: 'Auf GitHub öffnen', action: () => openUrl(`${gh!.url}/commit/${c.hash}`) }] : []),
    ]
    openMenu(e, items)
  }

  function branchMenu(b: BranchInfo, e: MouseEvent) {
    const items: MenuItem[] = []
    if (!b.current) {
      items.push({ label: b.remote ? 'Als lokalen Branch auschecken' : 'Auschecken', action: () => checkout(b) })
      if (current) {
        items.push(
          { label: `„${b.name}“ in „${current}“ mergen`, disabled: rewriting, action: () => mergeWith(b.name, 'default') },
          { label: `„${b.name}“ mergen (Merge-Commit / --no-ff)`, disabled: rewriting, action: () => mergeWith(b.name, 'no-ff') },
          { label: `„${b.name}“ als Squash-Merge`, disabled: rewriting, action: () => mergeWith(b.name, 'squash') },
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
    if (current && !b.current) {
      items.push({ label: `Mit „${current}“ vergleichen`, action: () => openCompare(current!, b.name, true) })
    }
    items.push({ label: 'Für Vergleich merken', action: () => ((compareMark = b.name), toast(`${b.name} für Vergleich gemerkt`, true)) })
    if (compareMark && compareMark !== b.name) {
      items.push({ label: `Vergleichen mit ${shortRef(compareMark)}`, action: () => openCompare(compareMark!, b.name, true) })
    }
    if (!b.remote) {
      items.push(
        { sep: true },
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
      if (!b.current) items.push({ label: 'Als Worktree auschecken…', action: () => addWorktree(b.name) })
    } else {
      items.push({
        label: 'Auf dem Remote löschen…',
        danger: true,
        action: async () => {
          const ok = await api.confirm(`„${b.name}“ auf dem Remote löschen?`, 'Der Branch verschwindet für alle. Lokale Branches bleiben erhalten.', 'Löschen')
          if (ok) run('Lösche…', () => unwrap(api.deleteRemoteBranch(b.name)), `${b.name} gelöscht`)
        },
      })
    }
    items.push({ sep: true }, { label: '✨ Branch zusammenfassen', action: () => aiSummarize({ kind: 'branch', branch: b.name }, `Zusammenfassung: ${b.name}`) })
    const pr = gh?.pulls.find((p) => p.branch === (b.remote ? b.name.replace(/^[^/]+\//, '') : b.name))
    if (pr) items.push({ label: `Pull Request #${pr.number} öffnen`, action: () => openUrl(pr.url) })
    items.push({ label: 'Name kopieren', action: () => copy(b.name, 'Name') })
    openMenu(e, items)
  }

  function tagMenu(t: string, e: MouseEvent) {
    openMenu(e, [
      { label: 'Zum Commit springen', action: () => jump(t) },
      { label: 'Für Vergleich merken', action: () => ((compareMark = t), toast(`Tag ${t} für Vergleich gemerkt`, true)) },
      ...(compareMark && compareMark !== t ? [{ label: `Vergleichen mit ${shortRef(compareMark)}`, action: () => openCompare(compareMark!, t, false) }] : []),
      { label: 'Name kopieren', action: () => copy(t, 'Name') },
      { sep: true },
      { label: 'Tag pushen', disabled: !hasRemote, action: () => pushTags(t) },
      { sep: true },
      {
        label: 'Tag löschen (lokal)…',
        danger: true,
        action: async () => {
          const ok = await api.confirm(`Tag „${t}“ löschen?`, 'Nur lokal – ein bereits gepushter Tag bleibt auf dem Remote.', 'Löschen')
          if (ok) run('Lösche…', () => unwrap(api.deleteTag(t)), `Tag ${t} gelöscht`)
        },
      },
      {
        label: 'Tag auf dem Remote löschen…',
        danger: true,
        disabled: !hasRemote,
        action: async () => {
          const ok = await api.confirm(`Tag „${t}“ auf dem Remote löschen?`, 'Der Tag verschwindet für alle; der lokale Tag bleibt.', 'Löschen')
          if (ok) run('Lösche…', () => unwrap(api.deleteRemoteTag(t)), `Tag ${t} auf dem Remote gelöscht`)
        },
      },
    ])
  }

  // Dropping branch A onto branch B offers what GitKraken offers.
  function branchDrop(src: DragSource, target: string, e: DragEvent) {
    if (isCommit(src)) {
      const short = src.hash.slice(0, 7)
      menu = {
        x: e.clientX,
        y: e.clientY,
        items: [
          { heading: `${short} → ${target}` },
          {
            label: `Commit ${short} in „${target}“ übernehmen (Cherry-pick)`,
            disabled: rewriting,
            action: () => run('Cherry-Pick…', () => unwrap(api.cherryPickTo(src.hash, target)), `${short} in ${target} übernommen`),
          },
        ],
      }
      return
    }
    const items: MenuItem[] = [
      { heading: `${src.name} → ${target}` },
      {
        label: `„${src.name}“ in „${target}“ mergen`,
        disabled: rewriting,
        action: () => run('Merge…', () => unwrap(api.mergeInto(src.name, target, 'default')), `${src.name} in ${target} gemergt`),
      },
      {
        label: `„${src.name}“ in „${target}“ mergen (--no-ff)`,
        disabled: rewriting,
        action: () => run('Merge…', () => unwrap(api.mergeInto(src.name, target, 'no-ff')), `${src.name} mit Merge-Commit in ${target} gemergt`),
      },
      {
        label: `„${src.name}“ in „${target}“ als Squash-Merge`,
        disabled: rewriting,
        action: () => run('Squash-Merge…', () => unwrap(api.mergeInto(src.name, target, 'squash')), `${src.name} als Squash-Merge in ${target} gestaged`),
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

{#snippet tabStrip()}
  <div class="rtabs">
    {#each tabsInfo.tabs as t (t.path)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div class="rtab" class:on={t.path === repo?.path} title={t.path} onclick={() => switchTab(t.path)}
        onauxclick={(e) => e.button === 1 && closeTab(t.path)} oncontextmenu={(e) => tabMenu(t, e)}>
        <span class="rtab-name">{t.name}</span>
        <button class="rtab-x" title="Tab schließen" onclick={(e) => { e.stopPropagation(); closeTab(t.path) }}>×</button>
      </div>
    {/each}
    <button class="rtab-add" class:on={!repo} title="Weiteres Repository öffnen" onclick={newTab}>＋</button>
  </div>
{/snippet}

{#snippet progressPill()}
  {#if progress}
    <div class="progress" title={progress.stage || progress.label}>
      <span class="progress-label">{progress.label}{#if progress.stage} · {progress.stage}{/if}{#if progress.percent !== null} {progress.percent} %{/if}</span>
      <span class="progress-bar"><span class:indet={progress.percent === null} style:width="{progress.percent ?? 30}%"></span></span>
      <button class="iconbtn" title="Abbrechen" onclick={() => api.cancelRemote()}>✕</button>
    </div>
  {/if}
{/snippet}

<div class="app">
  {#if !repo}
    <div class="titlebar" class:mac={isMac}>
      {#if tabsInfo.tabs.length > 0}{@render tabStrip()}{/if}
      <div class="spacer"></div>
      {@render progressPill()}
    </div>
    <div class="welcome">
      <div class="card">
        <h1>Git<span>werk</span></h1>
        <p class="dim">Öffne ein lokales Repository oder klone eines.</p>
        <div class="row">
          <button class="btn primary" onclick={() => openRepo(() => unwrap(api.openDialog()))}>Repository öffnen…</button>
          <button class="btn" onclick={initRepo}>Neues Repo…</button>
          <button class="btn" onclick={clone}>Klonen…</button>
          {#if busy}<span class="spin"></span>{/if}
        </div>
        <p class="dim kbd-hint">{isMac ? '⌘' : 'Strg+'}K öffnet die Befehlspalette</p>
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
    <div class="titlebar" class:mac={isMac}>
      {@render tabStrip()}
      <div class="chip" title={status?.tracking ? `verfolgt ${status.tracking}` : 'kein Upstream'}>
        <span class="dot" style:background={status?.detached ? 'var(--yellow)' : undefined}></span>
        ⎇ {status?.detached ? 'detached HEAD' : (status?.branch ?? '…')}
      </div>
      {#if gh?.current}
        <button class="chip gh-chip" onclick={() => openUrl(gh!.current!.url)} title="{gh.current.title}\nAuf GitHub öffnen">⇄ #{gh.current.number}</button>
      {:else if canCreatePr}
        <button class="chip gh-chip" onclick={() => (prOpen = true)} title="Pull Request für diesen Branch auf GitHub erstellen">⇄ PR erstellen</button>
      {/if}
      {#if gh?.checks && gh.checks.state !== 'none'}
        <button class="ci-dot ci-{gh.checks.state}" onclick={() => openUrl(gh!.checks!.url)}
          title="CI für HEAD: {gh.checks.state === 'success' ? 'alle erfolgreich' : gh.checks.state === 'failure' ? `${gh.checks.failed} fehlgeschlagen` : `${gh.checks.pending} laufen noch`} ({gh.checks.total} Checks)">
          {gh.checks.state === 'success' ? '✓' : gh.checks.state === 'failure' ? '✕' : '●'}
        </button>
      {/if}
      {#if gh?.error}<span class="gh-err" title={gh.error}>GitHub ⚠</span>{/if}
      {#if busy}<span class="spin" title={busy}></span>{/if}
      <div class="spacer"></div>
      {@render progressPill()}
      <span class="panel-toggles">
        <button class="btn icon-only" class:on={showLeft} onclick={toggleLeft} title="Linkes Panel {showLeft ? 'ausblenden' : 'einblenden'} ({isMac ? '⌘' : 'Strg+'}B)" aria-label="Linkes Panel">
          <svg width="16" height="14" viewBox="0 0 16 14"><rect x="0.75" y="0.75" width="14.5" height="12.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5" /><rect x="2.5" y="2.5" width="4" height="9" rx="1" fill="currentColor" opacity={showLeft ? 1 : 0.25} /></svg>
        </button>
        <button class="btn icon-only" class:on={showRight} onclick={toggleRight} title="Rechtes Panel {showRight ? 'ausblenden' : 'einblenden'} ({isMac ? '⌥⌘' : 'Strg+Alt+'}B)" aria-label="Rechtes Panel">
          <svg width="16" height="14" viewBox="0 0 16 14"><rect x="0.75" y="0.75" width="14.5" height="12.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5" /><rect x="9.5" y="2.5" width="4" height="9" rx="1" fill="currentColor" opacity={showRight ? 1 : 0.25} /></svg>
        </button>
      </span>
      <button class="btn icon-only" onclick={() => (palette = true)} title="Befehlspalette ({isMac ? '⌘' : 'Strg+'}K)">⌘K</button>
      <button class="btn" disabled={!!busy || !status?.undo} onclick={undo} title={status?.undo ? `Rückgängig: ${status.undo} (${isMac ? '⌘' : 'Strg+'}Z)` : 'Nichts zum Rückgängigmachen'}>
        ↶ Rückgängig
      </button>
      <button class="btn" disabled={!!busy || !hasRemote} onclick={fetchNow}>↓ Fetch</button>
      <button class="btn" disabled={!!busy || !status?.tracking} onclick={() => pullNow()} oncontextmenu={(e) => !busy && status?.tracking && pullMenu2(e)}
        title="{PULL_LABEL[prefs.pullMode]} – Rechtsklick für Rebase oder Merge">
        ⇣ Pull {#if status?.behind}<b>{status.behind}</b>{/if}
      </button>
      <button class="btn" disabled={!!busy || !hasRemote} onclick={pushNow} oncontextmenu={(e) => !busy && hasRemote && pushMenu(e)} title="Push – Rechtsklick für Force-Push, Tags und KI-Review">
        ⇡ Push {#if status?.ahead}<b>{status.ahead}</b>{/if}
      </button>
      <button class="btn" disabled={!!busy} onclick={newBranch}>⑂ Branch</button>
      <button class="btn" disabled={!!busy || changeCount === 0} onclick={stash}>⊟ Stash</button>
      <button class="btn icon-only" onclick={() => (reflogOpen = true)} title="Zeitmaschine (Reflog) anzeigen">⟲</button>
      <button class="btn icon-only" onclick={() => (configOpen = true)} title="Repository-Einstellungen & Remotes">⚙</button>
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

    {#if bisect}
      <div class="opbar bisectbar">
        <span class="op-ico">⌖</span>
        <b>Bisect</b>
        {#if bisect.found}
          {@const fc = commits.find((c) => c.hash === bisect.found)}
          <span>Erster schlechter Commit: <button class="link mono" onclick={() => selectAndShow(bisect.found!)}>{bisect.found.slice(0, 7)}</button> {fc?.subject ?? ''}</span>
          <div class="spacer"></div>
          <button class="btn small" onclick={() => explainNow({ kind: 'commit', hash: bisect.found! }, `Was ist in ${bisect.found!.slice(0, 7)} passiert?`)}>✨ Erklären</button>
          <button class="btn small primary" disabled={!!busy} onclick={bisectReset}>Bisect beenden</button>
        {:else if !bisect.good.length}
          <span>Markiere einen Commit, bei dem der Fehler noch nicht auftrat (Rechtsklick → „Als gut markieren“).</span>
          <div class="spacer"></div>
          <button class="btn small" disabled={!!busy} onclick={bisectReset}>Abbrechen</button>
        {:else}
          <span>
            Teste den ausgecheckten Commit
            {#if bisect.current}<button class="link mono" onclick={() => selectAndShow(bisect.current!)}>{bisect.current.slice(0, 7)}</button>{/if}
            – noch {bisectCount} {bisectCount === 1 ? 'Kandidat' : 'Kandidaten'}, etwa {bisect.steps} {bisect.steps === 1 ? 'Schritt' : 'Schritte'}
          </span>
          <div class="spacer"></div>
          <button class="btn small good" disabled={!!busy} onclick={() => bisectMark('good')}>✓ Gut</button>
          <button class="btn small bad" disabled={!!busy} onclick={() => bisectMark('bad')}>✕ Schlecht</button>
          <button class="btn small" disabled={!!busy} onclick={() => bisectMark('skip')}>Überspringen</button>
          <button class="btn small" disabled={!!busy} onclick={bisectReset}>Beenden</button>
        {/if}
      </div>
    {/if}

    <div class="main" style:grid-template-columns={mainCols}>
      {#if showLeft}
      <Sidebar
        onReflog={() => (reflogOpen = true)}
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
        onStashView={openStashView}
        onStashMenu={stashMenu}
        onBranchMenu={branchMenu}
        onTagMenu={tagMenu}
        onBranchDrop={branchDrop}
        onManageRemotes={() => (configOpen = true)}
        onRemoteMenu={remoteMenu}
        {worktrees}
        {submodules}
        pulls={gh?.pulls ?? []}
        onOpenRepo={(p) => openRepo(() => unwrap(api.open(p.startsWith('/') || /^[A-Za-z]:/.test(p) ? p : `${repo!.path}/${p}`)))}
        onAddWorktree={() => addWorktree()}
        onWorktreeMenu={worktreeMenu}
        onUpdateSubmodules={updateSubmodules}
        onPull={(pr) => openUrl(pr.url)}
        onPullMenu={pullMenu}
        {lfs}
        onLfsPull={lfsPull}
      />
      {/if}

      <section class="hist">
        <div class="toolbar">
          <input class="search" placeholder={searchMode === 'text' ? '⌕ Commits, Autoren, Refs oder SHA suchen…' : searchMode === 'string' ? '⌕ Text im Code: wann kam er rein oder raus?' : '⌕ Regulärer Ausdruck: geänderte Zeilen'} bind:value={filter} />
          {#if pickaxeBusy}<span class="spin search-spin"></span>{:else if searchMode !== 'text' && pickaxeHits}<span class="dim search-count">{pickaxeHits.length} {pickaxeHits.length === 1 ? 'Treffer' : 'Treffer'}</span>{/if}
          <select class="btn" bind:value={searchMode} title="Suchart" aria-label="Suchart">
            <option value="text">Nachricht</option>
            <option value="string">Code (-S)</option>
            <option value="regex">Code-Regex (-G)</option>
          </select>
          <select class="btn" value={allBranches ? 'all' : 'head'} onchange={(e) => (allBranches = e.currentTarget.value === 'all')}>
            <option value="all">Alle Branches</option>
            <option value="head">Nur aktueller Branch</option>
          </select>
        </div>
        <History
          commits={searchMode !== 'text' && pickaxeHits ? pickaxeHits : commits}
          filter={searchMode === 'text' ? filter : ''}
          flat={searchMode !== 'text' && !!pickaxeHits}
          multi={multiSet}
          {bisect}
          signatures={sigs}
          onVisible={loadSignatures}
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
              onSuggest={() => aiConflict(conflict!)}
            />
          </div>
        {:else if compareSpec}
          {@const cmp = compareSpec}
          <div class="diff-overlay">
            <CompareView
              from={cmp.from}
              to={cmp.to}
              threeDot={cmp.threeDot}
              loadCompare={(a, b, td) => unwrap(api.compare(a, b, td))}
              loadDiff={(a, b, td, path) => unwrap(api.diff({ kind: 'compare', from: a, to: b, threeDot: td, path }))}
              onSwap={() => (compareSpec = { from: cmp.to, to: cmp.from, threeDot: cmp.threeDot })}
              onToggleMode={() => (compareSpec = { ...cmp, threeDot: !cmp.threeDot })}
              onClose={() => (compareSpec = null)}
            />
          </div>
        {:else if stashView !== null}
          {@const si = stashView}
          <div class="diff-overlay">
            <StashView
              index={si}
              loadDetails={(i) => unwrap(api.stashDetails(i))}
              loadDiff={(i, path) => unwrap(api.diff({ kind: 'stash', index: i, path }))}
              onApply={(i, pop) => run('Stash…', () => unwrap(api.stashApply(i, pop)), pop ? 'Stash angewendet und entfernt' : 'Stash angewendet')}
              onBranch={stashBranchPrompt}
              onDrop={dropStash}
              onClose={() => (stashView = null)}
            />
          </div>
        {:else if fileView}
          {@const fv = fileView}
          <div class="diff-overlay">
            <FileView
              path={fv.path}
              initialMode={fv.mode}
              loadLog={() => unwrap(api.fileLog(fv.path))}
              loadBlame={(rev) => unwrap(api.blame(fv.path, rev))}
              onDiff={(hash) => showFileInCommit(hash, fv.path)}
              onCommit={selectAndShow}
              onRestore={(hash) => restoreFileFrom(hash, fv.path)}
              onClose={() => (fileView = null)}
              onLineMenu={(l, rev, e) => blameLineMenu(l, rev, fv.path, e)}
              onExplain={(l, rev) => explainLine(l, rev, fv.path)}
            />
          </div>
        {:else if file && fileIsImage}
          {@const f = file}
          <div class="diff-overlay">
            {#key f}
              <ImageDiff
                title={f.key.path}
                subtitle={diffSubtitle}
                load={() => unwrap(api.imagePair(f.src))}
                onClose={() => (file = null)}
                onFileView={f.src.kind === 'working' && f.src.untracked ? undefined : (mode) => openFileView(f.key.path, mode)}
              />
            {/key}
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
              onFileView={file.key.kind === 'working' && file.src.kind === 'working' && file.src.untracked ? undefined : (mode) => openFileView(file!.key.path, mode)}
              onEditor={file.key.kind === 'working' ? () => openEditor(file!.key.path) : undefined}
              notes={diffNotes}
              focus={diffNotes.length ? focusLine : null}
            />
          </div>
        {/if}
      </section>

      {#if showRight}
      <section class="detail">
        <div class="tabs">
          <button class:on={tab === 'changes'} onclick={() => setTab('changes')}>
            Änderungen{#if changeCount > 0}<span class="badge">{changeCount}</span>{/if}
          </button>
          <button class:on={tab === 'commit'} onclick={() => setTab('commit')}>Commit-Details</button>
        </div>
        {#if tab === 'changes' && status}
          {#if reviewResult}
            <ReviewPanel
              summary={reviewResult.summary}
              findings={reviewResult.findings}
              scope={reviewResult.scope}
              truncated={reviewResult.truncated}
              active={activeFinding}
              onOpen={openFinding}
              onClose={() => ((reviewResult = null), (activeFinding = null))}
            />
          {/if}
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
            onFileMenu={workingFileMenu}
            onSplit={aiSplit}
            {splitting}
          />
          <CommitBox
            branch={status.branch}
            stagedCount={status.staged.length}
            busy={!!busy}
            getLastMessage={() => unwrap(api.lastMessage())}
            onCommit={(msg, amend, sign) => run('Commit…', () => unwrap(api.commit(msg, amend, sign)), amend ? 'Commit geändert' : 'Commit erstellt')}
            onGenerate={generateMessage}
            onAiKey={() => askAiKey(false)}
            onReview={() => reviewNow('staged')}
            {reviewing}
          />
        {/if}
        {#if tab === 'commit'}
          {#if multi.length > 1}
            <MultiPanel
              commits={multiCommits}
              files={multiFiles}
              error={multiError}
              selected={file?.key ?? null}
              target={current ?? 'HEAD'}
              {canSquash}
              disabled={rewriting || !multiRange || !!busy}
              onFile={selectRangeFile}
              onFileMenu={(f, e) => fileMenu(f.path, e, [{ label: 'Änderung anzeigen', action: () => selectRangeFile(f) }, { sep: true }])}
              onPick={pickMany}
              onRevert={revertMany}
              onSquash={squashMany}
              onCopy={() => copy((multiRange?.sorted ?? multi).join('\n'), 'SHAs')}
              onClear={() => (multi = [])}
            />
          {:else if details}
            {@const d = details}
            <CommitMeta
              {signer}
              {d}
              selected={file?.key ?? null}
              onSelect={selectCommitFile}
              onFileMenu={(f, e) =>
                fileMenu(f.path, e, [
                  { label: 'Änderung anzeigen', action: () => selectCommitFile(f) },
                  { label: 'Diese Version wiederherstellen…', action: () => restoreFileFrom(d.hash, f.path) },
                  { sep: true },
                ])}
              checks={selChecks}
              onChecks={openUrl}
            />
          {:else}
            <div class="empty">Commit im Verlauf auswählen</div>
          {/if}
        {/if}
      </section>
      {/if}
    </div>

    <div class="status">
      <span>⎇ {status?.branch ?? '—'}</span>
      {#if status?.tracking}<span>↑{status.ahead} ↓{status.behind} gegenüber {status.tracking}</span>{/if}
      {#if status}<span>{status.staged.length} staged · {status.unstaged.length} geändert</span>{/if}
      <div class="spacer"></div>
      <button class="theme-btn" onclick={toggleAutoFetch} title="Automatischer Fetch {every(prefs.fetchMinutes)} – klicken zum Umschalten">{autoFetch ? '⟳ Auto-Fetch' : '⟳ aus'}</button>
      <button class="theme-btn" onclick={cycleTheme} title="Erscheinungsbild wechseln (System → Hell → Dunkel)">◐ {THEME_LABEL[theme.mode]}</button>
      <button class="theme-btn" onclick={() => (settings = 'general')} title="Einstellungen ({isMac ? '⌘,' : 'Strg+,'})">⚙ Einstellungen</button>
      <span>{commits.length >= LOG_LIMIT ? `${LOG_LIMIT}+ Commits` : `${commits.length} Commits`}</span>
      <span title={repo.path}>{repo.path}</span>
    </div>
  {/if}

  {#if prompt}
    <PromptModal spec={prompt} onClose={() => (prompt = null)} />
  {/if}
  {#if drag.commit && (drag.x || drag.y)}
    <div class="drag-hint" class:ok={!!drag.over} style:left="{drag.x + 18}px" style:top="{drag.y + 16}px">
      {#if drag.over}
        <div><b>{drag.commit.hash.slice(0, 7)}</b> → <b>{drag.over}</b></div><span>Loslassen: Cherry-pick</span>
      {:else}
        <b>{drag.commit.hash.slice(0, 7)}</b><span>Auf einen lokalen Branch ziehen zum Cherry-picken</span>
      {/if}
    </div>
  {:else if drag.branch && (drag.x || drag.y)}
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
  {#if palette}
    <CommandPalette {commands} onClose={() => (palette = false)} />
  {/if}
  {#if rebase}
    {@const rb = rebase}
    <RebaseModal branch={rb.branch} commits={rb.commits} onSubmit={(steps) => doRebase(rb.from, steps)} onClose={() => (rebase = null)} />
  {/if}
  {#if split}
    <SplitModal commits={split.commits} items={split.items} truncated={split.truncated} onSubmit={applySplit} onClose={() => (split = null)} />
  {/if}
  {#if settings}
    <SettingsModal section={settings} {toast} onGithubChanged={loadGithub} onClose={() => (settings = null)} />
  {/if}
  {#if reflogOpen}
    <ReflogModal {...reflogActions} onClose={() => (reflogOpen = false)} />
  {/if}
  {#if prOpen && current}
    <PrModal
      branch={current}
      bases={prBases}
      base={gh?.defaultBranch && prBases.includes(gh.defaultBranch) ? gh.defaultBranch : prBases[0]}
      needsPush={!status?.tracking || (status?.ahead ?? 0) > 0}
      onGenerate={generatePr}
      onSubmit={submitPr}
      onBrowser={gh?.compareUrl ? () => ((prOpen = false), openUrl(gh!.compareUrl!)) : null}
      onClose={() => (prOpen = false)}
    />
  {/if}
  {#if textOut}
    <TextModal title={textOut.title} text={textOut.text} hint={textOut.hint} onCopy={(t) => copy(t, 'Text')} onClose={() => (textOut = null)} />
  {/if}
  {#if configOpen}
    <RepoConfigModal
      loadConfig={() => unwrap(api.repoConfig())}
      saveConfig={(cfg) => run('Speichere…', () => unwrap(api.setRepoConfig(cfg)), 'Einstellungen gespeichert')}
      loadRemotes={() => unwrap(api.remoteList())}
      onAddRemote={(name, url) => run('Remote…', () => unwrap(api.remoteAdd(name, url)), `Remote ${name} hinzugefügt`)}
      onSetRemoteUrl={(name, url) => run('Remote…', () => unwrap(api.remoteSetUrl(name, url)), `URL für ${name} aktualisiert`)}
      onRenameRemote={(o, n) => run('Remote…', () => unwrap(api.remoteRename(o, n)), `Remote umbenannt in ${n}`)}
      onRemoveRemote={async (name) => {
        const ok = await api.confirm(`Remote „${name}“ entfernen?`, 'Die Remote-Konfiguration wird entfernt.', 'Entfernen')
        return ok ? run('Remote…', () => unwrap(api.remoteRemove(name)), `Remote ${name} entfernt`) : false
      }}
      onClose={() => (configOpen = false)}
    />
  {/if}
  <div class="toasts">
    {#each toasts as t (t.id)}
      <div class="toast" class:ok={t.ok}>
        <button class="toast-x" title="Schließen" onclick={() => closeToast(t.id)}>×</button>
        <div class="toast-text">{t.text}</div>
        {#if t.actions?.length}
          <div class="toast-acts">
            {#each t.actions as a (a.label)}
              <button class="btn small" onclick={() => (closeToast(t.id), a.run())}>{a.label}</button>
            {/each}
          </div>
        {/if}
        {#if t.detail}
          <details><summary>Meldung von Git</summary><pre>{t.detail}</pre></details>
        {/if}
      </div>
    {/each}
  </div>
</div>
