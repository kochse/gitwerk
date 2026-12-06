<script lang="ts">
  import { tr } from './i18n.svelte'
  import { untrack } from 'svelte'
  import type {
    AiSplitResult,
    MergeCheckResult,
    MergeOverview,
    ShipCommand,
    ShipState,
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
    RepoSummary,
    ResetMode,
    SplitCommit,
    StatusInfo,
    Submodule,
    SummarySpec,
    Tabs,
    Worktree,
    WorktreeStatus,
    WhatsNew,
    LfsInfo,
    PickaxeMode,
    PullMode,
    ReviewFinding,
    AiReviewResult,
    ExplainSpec,
    NewPullRequest,
    BlameLine
  } from '../../shared/types'
  import { api } from './api'
  import { GitError, matchesCommit, unwrap } from './util'
  import CommandPalette, { type Command } from './components/CommandPalette.svelte'
  import RebaseModal from './components/RebaseModal.svelte'
  import FileView from './components/FileView.svelte'
  import SplitModal from './components/SplitModal.svelte'
  import TextModal from './components/TextModal.svelte'
  import ShortcutsModal from './components/ShortcutsModal.svelte'
  import ReflogModal from './components/ReflogModal.svelte'
  import SnapshotsModal from './components/SnapshotsModal.svelte'
  import StackModal from './components/StackModal.svelte'
  import PrReviewView from './components/PrReviewView.svelte'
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
  import MergeCockpit from './components/MergeCockpit.svelte'
  import ImageDiff from './components/ImageDiff.svelte'
  import ReviewPanel from './components/ReviewPanel.svelte'
  import PrModal from './components/PrModal.svelte'
  import ShipPanel from './components/ShipPanel.svelte'
  import LocalChecksPanel from './components/LocalChecksPanel.svelte'
  import {
    checks as localChecks,
    checksBeforePush,
    loadChecks,
    onChecksUpdate,
    reloadChecks,
    saveChecks,
    startChecks,
    stopChecks
  } from './localChecks.svelte'
  import { shipLabel } from './ship'
  import WhatsNewBar from './components/WhatsNewBar.svelte'
  import WorktreesModal from './components/WorktreesModal.svelte'
  import MultiPanel from './components/MultiPanel.svelte'
  import TabStrip from './components/TabStrip.svelte'
  import TitleBar from './components/TitleBar.svelte'
  import ProgressPill from './components/ProgressPill.svelte'
  import WelcomeScreen from './components/WelcomeScreen.svelte'
  import BisectBar from './components/BisectBar.svelte'
  import HistoryHeader from './components/HistoryHeader.svelte'
  import StatusBar from './components/StatusBar.svelte'
  import LogPanel from './components/LogPanel.svelte'
  import Toasts from './components/Toasts.svelte'
  import DragHint from './components/DragHint.svelte'
  import { showLog, toast } from './notify.svelte'
  import { confirmConflicts, describePreview, previewConflicts, showConflictCheck } from './conflictPreview'
  import { drag, isCommit, type DragSource } from './dnd.svelte'
  import { setTheme, theme, THEME_LABEL } from './theme.svelte'
  import { every, prefs, setPref } from './prefs.svelte'
  import type { FileKey } from './components/types'

  const LOG_LIMIT = 5000
  const EMPTY_REFS: RefsInfo = { branches: [], tags: [], remotes: [], stashes: [] }

  let repo = $state<RepoInfo | null>(null)
  let recent = $state<string[]>([])
  let recentInfo = $state.raw<RepoSummary[]>([])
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
  let shortcuts = $state(false)
  let prompt = $state.raw<PromptSpec | null>(null)
  let menu = $state.raw<MenuSpec | null>(null)
  let conflict = $state<string | null>(null) // conflicted file open in the editor
  /** merge cockpit: open blocks per file and rebase progress while an operation runs */
  let mergeInfo = $state.raw<MergeOverview | null>(null)
  /** the project check after resolving: running, or its last result */
  let mergeCheck = $state.raw<{ running: true } | MergeCheckResult | null>(null)
  let tick = $state(0) // bumps whenever the working tree was re-read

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
  let snapshotsOpen = $state(false)
  let stacksOpen = $state(false)
  let prReview = $state<number | null>(null)
  let diffIgnoreWs = $state(false)
  let diffContext = $state(3)
  let settings = $state<SettingsSection | null>(null)
  let textOut = $state.raw<{ title: string; text: string; hint?: string; action?: { label: string; run: (text: string) => void } } | null>(
    null
  )
  let worktrees = $state.raw<Worktree[]>([])
  let worktreesOpen = $state(false)
  /** what changed since the repository was last marked as seen */
  let news = $state.raw<WhatsNew | null>(null)
  const freshSet = $derived(new Set(news?.hashes ?? []))
  const newsKnown = $derived(news ? new Set(commits.map((c) => c.hash)) : freshSet)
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
  /** last Claude Code /ship run of the shown repository */
  let ship = $state.raw<ShipState | null>(null)
  /** reloads the conflict editor: after restoring markers, and when Claude Code starts or finishes resolving */
  let conflictLoad = $state(0)
  const resolveRun = $derived(ship?.command === 'resolve' ? `${ship.startedAt}-${ship.running}` : '')
  let shipOpen = $state(false)
  /** the command the panel offers to start; null shows the last run */
  let shipIntent = $state<ShipCommand | null>(null)
  const autoFetch = $derived(prefs.autoFetch)

  const isMac = api.platform === 'darwin'
  const changeCount = $derived(status ? status.staged.length + status.unstaged.length + status.conflicted.length : 0)
  const hasRemote = $derived(refs.remotes.length > 0)
  const localSet = $derived(new Set(refs.branches.filter((b) => !b.remote).map((b) => b.name)))
  const remoteSet = $derived(new Set(refs.branches.filter((b) => b.remote).map((b) => b.name)))
  /** Checked-out branch, null when detached */
  const current = $derived(status && !status.detached ? status.branch : null)
  const OP_LABEL = $derived({ merge: tr('Merge'), rebase: tr('Rebase'), 'cherry-pick': tr('Cherry-Pick'), revert: tr('Revert') } as const)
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
          ? tr('Staged')
          : tr('Arbeitsverzeichnis')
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

  /** Shows an error with the way out its code allows; `retry` repeats the failed action, `label` names it. */
  function showError(e: unknown, retry?: () => void, label?: string) {
    const err = e as GitError
    const actions: { label: string; run: () => void }[] = []
    switch (err.code) {
      case 'local-changes':
      case 'untracked-overwritten':
        actions.push({ label: tr('Änderungen stashen…'), run: stash })
        break
      case 'push-rejected':
        actions.push({ label: tr('Pull'), run: () => pullNow() }, { label: tr('Force-Push (sicher)…'), run: forcePush })
        break
      case 'stale-lease':
        actions.push({ label: tr('Fetch'), run: fetchNow })
        break
      case 'no-ff':
        actions.push(
          { label: tr('Pull mit Rebase'), run: () => pullNow('rebase') },
          { label: tr('Pull mit Merge'), run: () => pullNow('merge') }
        )
        break
      case 'signing':
        actions.push({ label: tr('Einstellungen öffnen'), run: () => (settings = 'signing') })
        break
      case undefined:
        // an error Gitwerk has no own explanation for: Claude can explain it
        if (label && err.message)
          actions.push({
            label: tr('✨ Erklären'),
            run: () => explainNow({ kind: 'error', message: err.message, action: label }, tr('Fehler erklärt'))
          })
        break
      case 'identity':
        actions.push({ label: tr('Einstellungen öffnen'), run: () => (settings = 'git') })
        break
      case 'auth':
        actions.push({ label: tr('GitHub-Token festlegen'), run: () => (settings = 'github') })
        break
      case 'network':
      case 'locked':
        if (retry) actions.push({ label: tr('Erneut versuchen'), run: retry })
        break
    }
    toast(err.message, false, { actions, detail: err.detail })
  }

  async function refresh() {
    try {
      const [s, l, r] = await Promise.all([
        unwrap(api.status()),
        unwrap(api.log({ all: allBranches, limit: LOG_LIMIT })),
        unwrap(api.refs())
      ])
      status = s
      commits = l
      refs = r
      tick++
      // side lists: failures here should not hide the main data
      Promise.all([
        unwrap(api.worktrees()).catch(() => []),
        unwrap(api.submodules()).catch(() => []),
        unwrap(api.lfs()).catch(() => null)
      ]).then(([w, m, l]) => {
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

  // Claude Code /ship: runs live in the main process, one per repository
  $effect(() => {
    const path = repo?.path
    ship = null
    if (path)
      unwrap(api.shipState())
        .then((s) => repo?.path === path && (ship = s))
        .catch(() => {})
  })
  $effect(() =>
    api.onShip((s) => {
      const wasRunning = ship?.path === s.path && ship.running
      if (s.path === repo?.path) ship = s
      if (!s.running && (wasRunning || s.path !== repo?.path)) {
        const name = s.path.split(/[\\/]/).pop() ?? s.path
        const cmd = shipLabel(s.command)
        const text =
          s.outcome === 'success'
            ? tr('{cmd} für {name} ist fertig', { cmd, name })
            : s.outcome === 'stopped'
              ? tr('{cmd} für {name} abgebrochen', { cmd, name })
              : tr('{cmd} für {name} mit Fehler beendet', { cmd, name })
        if (!shipOpen || s.path !== repo?.path)
          toast(text, s.outcome === 'success', {
            actions: s.path === repo?.path ? [{ label: tr('Verlauf'), run: () => openShip(null) }] : []
          })
        notify(tr('Claude Code {cmd}', { cmd }), text)
        loadGithub()
      }
    })
  )
  // Local checks (.gitwerk/checks.json): runs live in the main process, one per repository
  $effect(() => {
    const path = repo?.path ?? null
    untrack(() => loadChecks(path))
  })
  $effect(() => api.onLocalChecks(onChecksUpdate))
  const openChecks = () => ((localChecks.open = true), reloadChecks())
  /** HEAD's commit, so a run that already passed there is not repeated before a push */
  const headSha = () => commits.find((c) => c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> ')))?.hash ?? null

  // "What's new since my last look": on opening a tab, after a fetch and when the window gets focus again
  let newsGen = 0 // a check that started before "Gesehen" must not bring the old news back
  async function checkNews() {
    const path = repo?.path
    if (!path) return
    const gen = ++newsGen
    const n = await unwrap(api.whatsNew()).catch(() => null)
    if (repo?.path === path && gen === newsGen) news = n
  }
  async function seenNow() {
    newsGen++
    try {
      // hide the bar only once it is saved, so quitting right away cannot bring it back
      await unwrap(api.markSeen())
      news = null
    } catch (e) {
      showError(e)
    }
  }
  $effect(() => {
    if (!repo?.path) return
    untrack(() => {
      news = null
      checkNews()
    })
  })
  $effect(() => {
    let last = 0
    const onFocus = () => Date.now() - last > 30_000 && ((last = Date.now()), checkNews())
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  })

  /** Opens the Claude Code panel: with a command to start it, null for the last run. */
  function openShip(command: ShipCommand | null) {
    shipIntent = ship?.running ? null : command
    shipOpen = true
  }
  async function startShip(command: ShipCommand = 'ship') {
    if (!current && command !== 'resolve') return
    const cmd = shipLabel(command)
    const n = status?.conflicted.length ?? 0
    const ok = await api.confirm(
      command === 'resolve'
        ? n === 1
          ? tr('1 Datei mit Claude Code lösen?')
          : tr('{n} Dateien mit Claude Code lösen?', { n })
        : command === 'fixci'
          ? tr('CI für „{branch}“ reparieren?', { branch: current })
          : tr('{cmd} für „{branch}“ starten?', { cmd, branch: current }),
      command === 'ship'
        ? tr(
            'Claude Code committet und pusht alle Änderungen, öffnet einen Pull Request und betreut ihn, bis er gemerged oder geschlossen ist. Das kann lange dauern und läuft im Hintergrund weiter.'
          )
        : command === 'steward'
          ? tr(
              'Claude Code betreut den Pull Request dieses Branches, bis er gemerged oder geschlossen ist: CI-Fehler, Konflikte und Review-Kommentare. Das kann lange dauern und läuft im Hintergrund weiter.'
            )
          : command === 'resolve'
            ? tr(
                'Claude Code löst die Konflikte in allen Dateien. Es committet nichts, setzt nichts fort und pusht nicht – du prüfst danach jede Datei und markierst sie als gelöst.'
              )
            : tr('Claude Code behebt den fehlgeschlagenen CI-Check, committet die Korrektur und pusht sie.'),
      tr('Starten')
    )
    if (!ok) return
    try {
      ship = await unwrap(api.shipStart(command))
      shipIntent = null
      shipOpen = true
    } catch (e) {
      showError(e, undefined, cmd)
    }
  }
  async function resumeShip(message: string) {
    try {
      ship = await unwrap(api.shipResume(message.trim() || undefined))
      shipIntent = null
    } catch (e) {
      showError(e, undefined, tr('Fortsetzen'))
    }
  }
  const resumeShipInTerminal = () => run(tr('Öffne…'), () => unwrap(api.shipResumeInTerminal()))
  async function stopShip() {
    const ok = await api.confirm(
      tr('{cmd} abbrechen?', { cmd: shipLabel(ship?.command) }),
      tr('Claude Code wird beendet. Was schon committet, gepusht oder als Pull Request geöffnet wurde, bleibt.'),
      tr('Abbrechen'),
      tr('Weiterlaufen lassen')
    )
    if (ok) await unwrap(api.shipStop()).catch((e) => showError(e))
  }
  function shipMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const busyRun = !!ship?.running
    menu = {
      x: r.right - 300,
      y: r.bottom + 4,
      items: [
        { label: tr('🚀 /ship: committen, pushen, PR betreuen'), disabled: busyRun || !hasRemote, action: () => openShip('ship') },
        { label: tr('🛟 /steward: bestehenden PR betreuen'), disabled: busyRun || !hasRemote, action: () => openShip('steward') },
        { label: tr('🔧 CI reparieren'), disabled: busyRun || !hasRemote, action: () => openShip('fixci') },
        { sep: true },
        {
          label: ship?.running ? tr('Laufenden Verlauf anzeigen') : tr('Letzten Verlauf anzeigen'),
          disabled: !ship,
          action: () => openShip(null)
        }
      ]
    }
  }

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
            notify(
              st === 'success' ? tr('CI erfolgreich') : tr('CI fehlgeschlagen'),
              tr('{name}: {p0} Checks{p1}', {
                name: repo?.name,
                p0: g!.checks!.total,
                p1: st === 'failure' ? tr(', {p0} fehlgeschlagen', { p0: g!.checks!.failed }) : ''
              })
            )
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
    checkNews()
    const moved = refs.branches.filter((b) => b.remote && before.get(b.name) !== b.commit).map((b) => b.name)
    if (moved.length) {
      const text = tr('Neue Commits auf {p0}{p1}', {
        p0: moved.slice(0, 3).join(', '),
        p1: moved.length > 3 ? tr(' und {p0} weiteren', { p0: moved.length - 3 }) : ''
      })
      toast(text, true)
      notify(repo?.name ?? tr('Gitwerk'), text)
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
    toast(prefs.autoFetch ? tr('Automatischer Fetch an ({p0})', { p0: every(prefs.fetchMinutes) }) : tr('Automatischer Fetch aus'), true)
  }

  // Recent list for the start page
  $effect(() => {
    repo
    unwrap(api.recent())
      .then((r) => (recent = r))
      .catch(() => {})
    if (!repo)
      unwrap(api.recentInfo())
        .then((r) => (recentInfo = r))
        .catch(() => {})
  })

  /** A folder dropped on the start page opens as a repository. */
  function dropFolder(e: DragEvent) {
    e.preventDefault()
    const f = e.dataTransfer?.files[0]
    const path = f ? api.pathOf(f) : ''
    if (path) openRepo(() => unwrap(api.open(path)))
  }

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

  /** show the whole file around the changes; reset when another file is opened */
  let fullContext = $state(false)
  $effect(() => {
    file
    fullContext = false
    diffContext = 3
  })

  // Diff of the selected file (reloads for working files when the tree changes)
  $effect(() => {
    const f = file
    const context = diffContext
    const ignoreWhitespace = diffIgnoreWs
    if (!f) {
      diff = null
      return
    }
    if (f.src.kind === 'working') tick
    const full = fullContext
    let live = true
    diffLoading = true
    unwrap(api.diff(f.src, full ? { context: 1000000, ignoreWhitespace } : { context, ignoreWhitespace }))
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

  // Merge cockpit data: reload whenever the status changes during an operation
  $effect(() => {
    const s = status
    if (!s?.operation) {
      mergeInfo = null
      return
    }
    void s.conflicted.join('\n')
    unwrap(api.mergeOverview())
      .then((m) => (mergeInfo = m))
      .catch(() => {})
  })
  /** opens the next conflicted file after `after`, or closes the editor when none is left */
  function nextConflict(after: string | null) {
    const list = status?.conflicted ?? []
    const rest = list.filter((p) => p !== after)
    const i = after ? list.indexOf(after) : -1
    conflict = rest.length ? (list.slice(i + 1).find((p) => p !== after) ?? rest[0]) : null
  }
  async function applyTrivial(paths?: string[]) {
    await run(tr('Löse triviale Konflikte…'), async () => {
      const r = await unwrap(api.applyTrivial(paths))
      toast(
        r.files
          ? tr('{blocks} Blöcke gelöst, {files} Dateien fertig', { blocks: r.blocks, files: r.files })
          : tr('{blocks} Blöcke gelöst', { blocks: r.blocks }),
        true
      )
    })
  }
  /** a check result belongs to the resolved state it ran on: new conflicts or the end of the operation clear it */
  $effect(() => {
    if (!status?.operation || status.conflicted.length) mergeCheck = null
  })
  async function runMergeCheck() {
    mergeCheck = { running: true }
    try {
      const r = await unwrap(api.runMergeCheck())
      mergeCheck = r
      if (r.ok) toast(tr('Prüfung bestanden: {command}', { command: r.command }), true)
      else showMergeCheck(r)
    } catch (e) {
      mergeCheck = null
      toast((e as Error).message)
    }
  }
  function showMergeCheck(r: MergeCheckResult) {
    textOut = {
      title: r.ok
        ? tr('Prüfung bestanden: {command}', { command: r.command })
        : tr('Prüfung fehlgeschlagen: {command}', { command: r.command }),
      text: r.output || tr('(keine Ausgabe)'),
      hint: r.ok ? undefined : tr('Lies dir die Fehler an, bevor du fortsetzt – der Merge-Commit enthielte sie.')
    }
  }
  async function enableRerere() {
    if (
      await run(
        tr('Schalte git rerere ein…'),
        () => unwrap(api.setRerere(true)),
        tr('Konfliktlösungen werden ab jetzt gemerkt (git rerere)')
      )
    )
      unwrap(api.mergeOverview())
        .then((m) => (mergeInfo = m))
        .catch(() => {})
  }

  async function regenerateLock(path: string) {
    await run(tr('Erzeuge Lockfile neu…'), async () => {
      const cmd = await unwrap(api.regenerateLockfile(path))
      toast(tr('{path} neu erzeugt ({cmd})', { path, cmd }), true)
    })
  }

  // Close the conflict editor once the file is resolved
  $effect(() => {
    const s = status
    if (s && conflict && !s.conflicted.includes(conflict)) conflict = null
  })

  // Esc closes the diff or conflict editor and returns to the history
  $effect(() => {
    if (!file && !conflict && !fileView && !compareSpec && stashView === null && prReview === null) return
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !prompt &&
        !menu &&
        !palette &&
        !rebase &&
        !split &&
        !textOut &&
        !prOpen &&
        !reflogOpen &&
        !snapshotsOpen &&
        !worktreesOpen &&
        !stacksOpen &&
        !configOpen &&
        !settings
      ) {
        file = null
        conflict = null
        fileView = null
        compareSpec = null
        stashView = null
        prReview = null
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
  const mainCols = $derived(`${showLeft ? '236px ' : ''}minmax(0, 1fr)${showRight ? ' 420px' : ''}`)

  // ⌘K / Ctrl+K: command palette. Arrow keys / j k move through the history or the file list,
  // Enter opens the first file of a commit, S stages or unstages the selected file.
  const modalOpen = $derived(
    !!(
      prompt ||
      menu ||
      palette ||
      rebase ||
      split ||
      textOut ||
      reflogOpen ||
      snapshotsOpen ||
      worktreesOpen ||
      stacksOpen ||
      configOpen ||
      settings ||
      prOpen ||
      shortcuts
    )
  )
  $effect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!prompt && !rebase && !split && !textOut && !reflogOpen && !snapshotsOpen && !stacksOpen && !configOpen && !settings && !prOpen)
          palette = !palette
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
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (e.key === '?' && !mod && !typing && !modalOpen) {
        e.preventDefault()
        shortcuts = true
        return
      }
      if (mod || e.altKey || !repo || modalOpen || conflict) return
      if (typing) return
      const key = e.key
      if (key === 'ArrowDown' || key === 'j') move(1)
      else if (key === 'ArrowUp' || key === 'k') move(-1)
      else if (key === 'Enter' && tab === 'commit' && details?.files[0] && !file) selectCommitFile(details.files[0])
      else if ((key === 's' || key === 'S') && file?.key.kind === 'working') {
        const k = file.key
        if (k.staged) run(tr('Unstage…'), () => unwrap(api.unstage([k.path])))
        else run(tr('Stage…'), () => unwrap(api.stage([k.path])))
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
      busy = tr('Öffne…')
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
    news = null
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
      src: { kind: 'working', path: f.path, staged, untracked: f.code === '?' }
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
      { label: tr('Datei-Historie'), action: () => openFileView(path, 'history') },
      { label: tr('Blame'), action: () => openFileView(path, 'blame') },
      { sep: true },
      { label: tr('Im Editor öffnen'), action: () => openEditor(path) },
      { label: tr('Im {FOLDER_APP} zeigen', { FOLDER_APP }), action: () => showFolder(path) },
      { label: tr('Pfad kopieren'), action: () => copy(path, tr('Pfad')) },
      ...(after.length ? [{ sep: true } as MenuItem, ...after] : [])
    ])
  }

  function gitignoreItems(path: string): MenuItem[] {
    const items: MenuItem[] = [
      { heading: 'Zu .gitignore hinzufügen' },
      { label: path, action: () => run('.gitignore…', () => unwrap(api.addToGitignore(path)), `${path} ignoriert`) }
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
      ? [{ label: tr('Unstage'), action: () => run(tr('Unstage…'), () => unwrap(api.unstage([f.path]))) }]
      : [
          { label: tr('Stage'), action: () => run(tr('Stage…'), () => unwrap(api.stage([f.path]))) },
          { label: tr('Änderungen verwerfen…'), danger: true, action: () => discard(f) }
        ]
    extra.push({
      label: 'Nur diese Datei stashen…',
      action: () =>
        (prompt = {
          title: `„${f.path}“ stashen`,
          placeholder: 'Nachricht (optional)',
          okLabel: 'Stash',
          allowEmpty: true,
          onSubmit: (msg) => run('Stash…', () => unwrap(api.stash(msg, { paths: [f.path] })), `${f.path} gestasht`)
        })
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
    searchMode !== 'text' && pickaxeHits
      ? pickaxeHits
      : filter.trim() && searchMode === 'text'
        ? commits.filter((c) => matchesCommit(c, filter))
        : commits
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
    run(tr('Cherry-Pick…'), () => unwrap(api.cherryPickMany(r.sorted)), tr('{n} Commits übernommen', { n: r.sorted.length }))
  }
  async function revertMany() {
    const r = multiRange
    if (!r) return
    const ok = await api.confirm(
      tr('{n} Commits revertieren?', { n: r.sorted.length }),
      tr('Für jeden Commit entsteht ein Revert-Commit, der neueste zuerst.'),
      tr('Revertieren')
    )
    if (ok) run(tr('Revert…'), () => unwrap(api.revertMany([...r.sorted].reverse())), tr('{n} Commits revertiert', { n: r.sorted.length }))
  }
  function squashMany() {
    const r = multiRange
    if (!r || !current) return
    const first = multiCommits[0]
    prompt = {
      title: tr('{n} Commits zusammenfassen', { n: r.sorted.length }),
      hint: tr('Die Commits werden zu einem einzigen zusammengefasst. „Rückgängig“ stellt sie wieder her.'),
      placeholder: tr('Commit-Nachricht'),
      initial: first?.subject ?? '',
      okLabel: tr('Zusammenfassen'),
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
      }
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
      run(tr('Branch…'), () => unwrap(api.createBranch(b.name, false, b.hash)), tr('Branch {name} wiederhergestellt', { name: b.name }))
    },
    onBranch: (e: ReflogEntry) => {
      reflogOpen = false
      prompt = {
        title: tr('Branch auf {p0} erstellen', { p0: e.hash.slice(0, 7) }),
        placeholder: tr('z. B. rettung/alter-stand'),
        okLabel: tr('Erstellen'),
        checkbox: tr('Direkt auschecken'),
        onSubmit: (name, co) => run(tr('Branch…'), () => unwrap(api.createBranch(name, co, e.hash)), tr('Branch {name} erstellt', { name }))
      }
    },
    onCheckout: (e: ReflogEntry) => {
      reflogOpen = false
      run(tr('Checkout…'), () => unwrap(api.checkoutCommit(e.hash)), tr('{p0} ausgecheckt', { p0: e.hash.slice(0, 7) }))
    },
    onReset: async (e: ReflogEntry) => {
      const target = current ? `„${current}“` : 'HEAD'
      const ok = await api.confirm(
        tr('{target} auf {p0} zurücksetzen?', { target, p0: e.hash.slice(0, 7) }),
        tr('Nicht committete Änderungen gehen verloren (reset --hard). Mit „Rückgängig“ lässt sich der Branch zurückholen.'),
        tr('Zurücksetzen')
      )
      if (!ok) return
      reflogOpen = false
      run(tr('Reset…'), () => unwrap(api.reset(e.hash, 'hard')), tr('Auf {p0} zurückgesetzt', { p0: e.hash.slice(0, 7) }))
    },
    onShow: (hash: string) => {
      reflogOpen = false
      selectAndShow(hash)
    }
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
  /** "Verlauf" in the sidebar: closes whatever covers the history */
  function showHistory() {
    setTab('commit')
    compareSpec = null
    stashView = null
  }

  function openConflict(path: string) {
    file = null
    conflict = path
  }

  const checkout = (b: BranchInfo) =>
    run(
      tr('Checkout…'),
      () => unwrap(api.checkout(b.name, b.remote)),
      tr('Ausgecheckt: {name}', { name: b.remote ? b.name.split('/').slice(1).join('/') : b.name })
    )

  const newBranch = () =>
    (prompt = {
      title: tr('Neuer Branch'),
      placeholder: tr('z. B. feature/neues-feature'),
      okLabel: tr('Erstellen'),
      checkbox: tr('Direkt auschecken'),
      onSubmit: (name, co) => run(tr('Branch…'), () => unwrap(api.createBranch(name, co)), tr('Branch {name} erstellt', { name }))
    })

  const stash = () =>
    (prompt = {
      title: tr('Änderungen stashen'),
      placeholder: tr('Nachricht (optional)'),
      okLabel: tr('Stash'),
      onSubmit: (msg) => run(tr('Stash…'), () => unwrap(api.stash(msg)), tr('Änderungen gestasht'))
    })

  const clone = () =>
    (prompt = {
      title: tr('Repository klonen'),
      placeholder: 'https://github.com/user/repo.git',
      okLabel: tr('Zielordner wählen…'),
      onSubmit: (url) => openRepo(() => unwrap(api.clone(url)))
    })

  async function discard(f: FileChange) {
    const ok = await api.confirm(
      tr('Änderungen an „{path}“ verwerfen?', { path: f.path }),
      f.code === '?' ? tr('Die neue Datei wird gelöscht.') : tr('Die Änderungen gehen verloren.'),
      tr('Verwerfen')
    )
    if (ok) run(tr('Verwerfe…'), () => unwrap(api.discard(f)))
  }

  async function deleteBranch(b: BranchInfo) {
    const ok = await api.confirm(
      tr('Branch „{name}“ löschen?', { name: b.name }),
      tr('Nur möglich, wenn er vollständig gemergt ist.'),
      tr('Löschen')
    )
    if (ok) run(tr('Lösche…'), () => unwrap(api.deleteBranch(b.name)), tr('Branch {name} gelöscht', { name: b.name }))
  }

  async function merge(b: BranchInfo) {
    const preview = await previewConflicts('merge', b.name)
    const ok = await api.confirm(
      tr('„{name}“ in „{branch}“ mergen?', { name: b.name, branch: status?.branch }),
      preview ? describePreview(preview) : '',
      tr('Mergen')
    )
    if (ok) run(tr('Merge…'), () => unwrap(api.merge(b.name)), `${b.name} gemergt`)
  }

  // ---- undo, partial staging, conflicts ------------------------------------

  const undo = () =>
    run(tr('Rückgängig…'), async () => {
      const label = await unwrap(api.undo())
      toast(tr('Rückgängig gemacht: {label}', { label }), true)
    })

  async function applyPatch(patch: string, mode: PatchMode, what: string) {
    if (mode === 'discard') {
      const ok = await api.confirm(tr('{what} verwerfen?', { what }), tr('Die Änderungen gehen verloren.'), tr('Verwerfen'))
      if (!ok) return
    }
    const target = file
    const ok = await run(tr('Übernehme…'), () => unwrap(api.applyPatch(patch, mode)))
    // Staging lines of a new file makes git track it: the rest is now a normal unstaged change.
    // Only for that file – another one may have been selected in the meantime.
    if (ok && file === target && file?.src.kind === 'working' && file.src.untracked)
      file = { ...file, src: { ...file.src, untracked: false } }
  }

  const resolve = (path: string, side: 'ours' | 'theirs') =>
    run(
      tr('Löse…'),
      () => unwrap(api.resolveConflict(path, side)),
      tr('{path}: {p0} Version übernommen', { path, p0: side === 'ours' ? 'unsere' : 'deren' })
    )

  async function abortOp() {
    const op = status?.operation
    if (!op) return
    const ok = await api.confirm(
      tr('{op} abbrechen?', { op: OP_LABEL[op] }),
      tr('Der Stand vor dem Start wird wiederhergestellt.'),
      tr('{op} abbrechen', { op: OP_LABEL[op] }),
      tr('Weitermachen')
    )
    if (ok) run(tr('Breche ab…'), () => unwrap(api.abortOperation()), tr('{op} abgebrochen', { op: OP_LABEL[op] }))
  }

  /** A merge, cherry-pick or revert asks for the commit message first (prefilled with how each conflict was resolved). */
  async function continueOp() {
    const op = status?.operation
    const message = op && op !== 'rebase' ? await unwrap(api.mergeMessage()).catch(() => null) : null
    if (message === null) {
      run(tr('Fortsetzen…'), () => unwrap(api.continueOperation()), tr('Fortgesetzt'))
      return
    }
    textOut = {
      title: tr('{op} abschließen', { op: OP_LABEL[op!] }),
      text: message,
      hint: tr('Commit-Nachricht – von git vorbereitet, ergänzt um die gelösten Konflikte.'),
      action: {
        label: tr('Committen & fortsetzen'),
        run: (text) => {
          textOut = null
          run(tr('Fortsetzen…'), () => unwrap(api.continueOperation(text)), tr('Fortgesetzt'))
        }
      }
    }
  }

  // ---- AI commit messages -------------------------------------------------------

  function askAiKey(invalid: boolean) {
    prompt = {
      title: invalid ? tr('API-Schlüssel ungültig') : tr('Anthropic-API-Schlüssel'),
      hint: invalid
        ? tr('Der gespeicherte Schlüssel wurde abgelehnt. Bitte einen gültigen Schlüssel eingeben.')
        : tr('Für KI-Commit-Nachrichten. Wird im macOS-Schlüsselbund gespeichert. Leer speichern, um ihn zu entfernen.'),
      placeholder: tr('sk-ant-…'),
      okLabel: tr('Speichern'),
      secret: true,
      allowEmpty: true,
      onSubmit: (key) =>
        run(tr('Speichere…'), () => unwrap(api.setAiKey(key)), key ? tr('API-Schlüssel gespeichert') : tr('API-Schlüssel entfernt'))
    }
  }

  async function generateMessage(amend: boolean): Promise<{ summary: string; body: string } | null> {
    try {
      const r = await unwrap(api.aiCommitMessage(amend))
      if ('needKey' in r) {
        askAiKey(r.invalid)
        toast(r.invalid ? tr('Der API-Schlüssel wurde abgelehnt.') : tr('Für KI-Nachrichten wird ein Anthropic-API-Schlüssel benötigt.'))
        return null
      }
      if (r.truncated) toast(tr('Sehr großer Diff – Claude hat nur den Anfang und die Dateiübersicht gesehen.'), true)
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
    toast(invalid ? tr('Der API-Schlüssel wurde abgelehnt.') : tr('Für KI-Funktionen wird ein Anthropic-API-Schlüssel benötigt.'))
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
    run(
      tr('Commits…'),
      () => unwrap(api.applySplit(commits)),
      commits.length === 1 ? tr('Commit erstellt') : tr('{n} Commits erstellt', { n: commits.length })
    )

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
    busy = tr('Claude fasst zusammen…')
    try {
      const r = await unwrap(api.aiSummarize(spec))
      if (keyOk(r) && 'text' in r)
        textOut = {
          title,
          text: r.text,
          hint: r.truncated
            ? tr('Großer Diff – Claude hat nur einen Teil davon gesehen, dazu alle Commit-Nachrichten.')
            : tr('Von Claude geschrieben – vor dem Verwenden prüfen.')
        }
    } catch (e) {
      toast((e as Error).message)
    } finally {
      busy = null
    }
  }

  // ---- interactive rebase -----------------------------------------------------------

  async function startRebase(c: Commit) {
    if (!current) return toast(tr('Interaktiver Rebase braucht einen ausgecheckten Branch.'))
    try {
      const list = await unwrap(api.rebasePlan(c.hash))
      if (list.length === 0) return toast(tr('Keine Commits zum Umsortieren.'))
      rebase = { from: c.hash, branch: current, commits: list }
    } catch (e) {
      toast((e as Error).message)
    }
  }

  const doRebase = (from: string, steps: RebaseStep[]) =>
    run(tr('Rebase…'), () => unwrap(api.interactiveRebase(from, steps)), tr('Rebase abgeschlossen'))

  // ---- worktrees, GitHub ---------------------------------------------------------------

  function addWorktree(branch?: string) {
    if (!repo) return
    const parent = repo.path.replace(/[\\/][^\\/]+$/, '')
    const exists = (b: string) => localSet.has(b)
    prompt = {
      title: branch ? tr('„{branch}“ als Worktree auschecken', { branch }) : tr('Neuer Worktree'),
      hint: branch
        ? tr('Ein zweiter Ordner mit diesem Branch – gleichzeitig mit dem aktuellen bearbeitbar.')
        : tr('Name eines bestehenden oder neuen Branches. Der Ordner entsteht neben dem Repository.'),
      placeholder: tr('z. B. feature/neues-feature'),
      initial: branch ?? '',
      okLabel: tr('Worktree anlegen'),
      onSubmit: (name) => {
        const b = name.trim()
        if (!b) return
        const path = `${parent}/${repo!.name}-${b.replace(/[^\w.-]+/g, '-')}`
        run(
          tr('Worktree…'),
          async () => {
            await unwrap(api.addWorktree(path, b, !exists(b)))
            await openRepo(() => unwrap(api.open(path)))
          },
          tr('Worktree {b} angelegt', { b })
        )
      }
    }
  }

  async function removeWorktreeFromOverview(w: WorktreeStatus): Promise<boolean> {
    const ok = await api.confirm(
      tr('Worktree „{path}“ entfernen?', { path: w.path }),
      tr('Der Ordner wird gelöscht. Nur möglich ohne uncommittete Änderungen; der Branch bleibt.'),
      tr('Entfernen')
    )
    if (!ok) return false
    const open = tabsInfo.tabs.find((t) => t.path === w.path)
    if (open) await closeTab(open.path)
    return run(tr('Entferne…'), () => unwrap(api.removeWorktree(w.path)), tr('Worktree entfernt'))
  }

  function worktreeMenu(w: Worktree, e: MouseEvent) {
    const items: MenuItem[] = [
      { label: tr('Pfad kopieren'), action: () => copy(w.path, tr('Pfad')) },
      { label: tr('Worktree-Übersicht…'), action: () => (worktreesOpen = true) }
    ]
    if (!w.current) {
      items.unshift({ label: tr('Als Tab öffnen'), action: () => openRepo(() => unwrap(api.open(w.path))) }, { sep: true })
      items.push(
        { sep: true },
        {
          label: tr('Worktree entfernen…'),
          danger: true,
          disabled: w.locked,
          action: async () => {
            const ok = await api.confirm(
              tr('Worktree „{path}“ entfernen?', { path: w.path }),
              tr('Der Ordner wird gelöscht. Nur möglich ohne uncommittete Änderungen; der Branch bleibt.'),
              tr('Entfernen')
            )
            if (!ok) return
            const open = tabsInfo.tabs.find((t) => t.path === w.path)
            if (open) await closeTab(open.path)
            run(tr('Entferne…'), () => unwrap(api.removeWorktree(w.path)), tr('Worktree entfernt'))
          }
        }
      )
    }
    openMenu(e, items)
  }

  const openUrl = (url: string) => run(tr('Öffne…'), () => unwrap(api.openUrl(url)))

  function pullMenu(pr: PullRequest, e: MouseEvent) {
    const remoteName = refs.branches.find((b) => b.remote && b.name.endsWith('/' + pr.branch))
    openMenu(e, [
      { heading: `#${pr.number} ${pr.branch} → ${pr.base}` },
      { label: tr('Auf GitHub öffnen'), action: () => openUrl(pr.url) },
      ...(remoteName ? [{ label: tr('Branch auschecken'), action: () => checkout(remoteName) }] : []),
      { label: tr('Link kopieren'), action: () => copy(pr.url, tr('Link')) }
    ])
  }

  // ---- network actions with progress ---------------------------------------------

  const initRepo = () => openRepo(() => unwrap(api.initDialog()))
  const fetchNow = () => run(tr('Fetch…'), async () => (await unwrap(api.fetch()), loadGithub(), checkNews()), tr('Fetch abgeschlossen'))
  const PULL_LABEL = $derived({ ff: tr('Pull'), rebase: tr('Pull mit Rebase'), merge: tr('Pull mit Merge') } as const)
  const pullNow = (mode: PullMode = prefs.pullMode) =>
    run(`${PULL_LABEL[mode]}…`, () => unwrap(api.pull(mode)), tr('{label} abgeschlossen', { label: PULL_LABEL[mode] }))
  const pushNow = async () =>
    (await checksBeforePush(headSha())) && run(tr('Push…'), async () => (await unwrap(api.push()), loadGithub()), tr('Push abgeschlossen'))
  async function forcePush() {
    const ok = await api.confirm(
      tr('„{p0}“ auf dem Remote überschreiben?', { p0: current ?? 'HEAD' }),
      tr(
        'Force-Push mit Lease: Der Remote-Branch wird durch deinen ersetzt – aber nur, wenn dort seit deinem letzten Fetch niemand etwas gepusht hat. So gehen keine fremden Commits verloren.'
      ),
      tr('Überschreiben')
    )
    if (ok && (await checksBeforePush(headSha())))
      run(tr('Force-Push…'), async () => (await unwrap(api.push(true)), loadGithub()), tr('Force-Push abgeschlossen'))
  }
  const pushTags = (name: string | null) =>
    run(tr('Push…'), () => unwrap(api.pushTags(name)), name ? tr('Tag {name} gepusht', { name }) : tr('Alle Tags gepusht'))

  /** Branch is not on the remote yet, or there is something to pull or push */
  const syncDue = $derived(!!status?.ahead || !!status?.behind || (hasRemote && !!status?.branch && !status?.tracking && !status?.detached))
  const syncLabel = $derived(
    !status?.tracking && hasRemote && status?.branch && !status.detached
      ? tr('Branch {name} zum ersten Mal pushen', { name: status.branch })
      : status?.behind && status.ahead
        ? tr('Fetch, {pull}, dann Push', { pull: PULL_LABEL[prefs.pullMode] })
        : status?.behind
          ? tr('Fetch und {pull}', { pull: PULL_LABEL[prefs.pullMode] })
          : status?.ahead
            ? tr('Fetch und Push')
            : tr('Fetch: nach neuen Commits auf dem Remote sehen')
  )
  /** One button for fetch, pull and push: fetches, pulls what is new, pushes what is local. */
  async function syncNow() {
    if (!status) return
    if (!status.tracking) {
      if (hasRemote && status.branch && !status.detached) return pushNow()
      return fetchNow()
    }
    if (status.ahead > 0 && !(await checksBeforePush(headSha()))) return
    const mode = prefs.pullMode
    let pulled = false
    let pushed = false
    await run(tr('Synchronisiere…'), async () => {
      await unwrap(api.fetch())
      let s = await unwrap(api.status())
      if (s.behind > 0) {
        await unwrap(api.pull(mode))
        pulled = true
        s = await unwrap(api.status())
      }
      if (s.ahead > 0) {
        await unwrap(api.push())
        pushed = true
      }
      loadGithub()
    }).then(
      (ok) =>
        ok &&
        toast(
          pulled && pushed
            ? tr('Synchronisiert: geholt und gepusht')
            : pulled
              ? tr('Synchronisiert: neue Commits geholt')
              : pushed
                ? tr('Synchronisiert: gepusht')
                : tr('Alles auf dem neuesten Stand'),
          true
        )
    )
  }
  function syncMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    menu = {
      x: r.right - 260,
      y: r.bottom + 4,
      items: [
        { label: tr('↓ Fetch'), disabled: !hasRemote, action: fetchNow },
        { sep: true },
        { heading: tr('Pull') },
        { label: tr('Nur Fast-Forward'), disabled: !status?.tracking, action: () => pullNow('ff') },
        { label: tr('Mit Rebase (lokale Commits obendrauf)'), disabled: !status?.tracking, action: () => pullNow('rebase') },
        { label: tr('Mit Merge (Merge-Commit)'), disabled: !status?.tracking, action: () => pullNow('merge') },
        { sep: true },
        { heading: tr('Push') },
        { label: tr('Push'), disabled: !hasRemote, action: pushNow },
        { label: tr('Force-Push (mit Lease)…'), disabled: !current || !hasRemote, action: forcePush },
        { label: tr('Alle Tags pushen'), disabled: refs.tags.length === 0 || !hasRemote, action: () => pushTags(null) },
        { sep: true },
        { label: tr('🔍 KI-Review der ungepushten Commits'), action: () => reviewNow('unpushed') },
        { label: tr('Pull-Standard festlegen…'), action: () => (settings = 'general') }
      ]
    }
  }

  /** menu below the element that was clicked */
  function menuBelow(e: MouseEvent, items: MenuItem[]) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    menu = { x: r.left, y: r.bottom + 4, items }
  }
  function repoMenu(e: MouseEvent) {
    const others = tabsInfo.tabs.filter((t) => t.path !== repo?.path)
    menuBelow(e, [
      { heading: repo?.path ?? '' },
      ...others.map((t) => ({ label: tr('Wechseln zu {name}', { name: t.name }), action: () => switchTab(t.path) })),
      { label: tr('Weiteres Repository öffnen…'), action: newTab },
      { sep: true },
      { label: tr('Im Editor öffnen'), action: () => openEditor() },
      { label: tr('Terminal hier öffnen'), action: openTerminal },
      { label: tr('Im {FOLDER_APP} zeigen', { FOLDER_APP }), action: () => showFolder() },
      { sep: true },
      { label: tr('Repository-Einstellungen und Remotes…'), action: () => (configOpen = true) },
      { label: tr('Zeitmaschine (Reflog)…'), action: () => (reflogOpen = true) },
      { sep: true },
      { label: tr('Tab schließen'), action: () => repo && closeTab(repo.path) }
    ])
  }
  function branchSwitchMenu(e: MouseEvent) {
    const local = refs.branches.filter((b) => !b.remote && !b.current).sort((a, b) => (b.date ?? 0) - (a.date ?? 0))
    menuBelow(e, [
      { heading: tr('Branch wechseln') },
      ...local.slice(0, 15).map((b) => ({ label: `⎇ ${b.name}`, action: () => checkout(b) })),
      ...(local.length === 0 ? [{ label: tr('Keine weiteren Branches'), disabled: true, action: () => {} }] : []),
      { sep: true },
      { label: tr('Neuer Branch…'), action: newBranch },
      ...(gh?.current
        ? [{ label: tr('Pull Request #{n} öffnen', { n: gh.current.number }), action: () => openUrl(gh!.current!.url) }]
        : canCreatePr
          ? [{ label: tr('Pull Request erstellen…'), action: () => (prOpen = true) }]
          : [])
    ])
  }
  function compareMenu(e: MouseEvent) {
    const base = current ?? 'HEAD'
    const others = refs.branches
      .filter((b) => !b.current)
      .sort((a, b) => (b.date ?? 0) - (a.date ?? 0))
      .slice(0, 20)
    menuBelow(e, [
      { heading: tr('„{base}“ vergleichen mit …', { base }) },
      ...others.map((b) => ({ label: `${b.remote ? '☁' : '⎇'} ${b.name}`, action: () => openCompare(b.name, base, true) })),
      ...(others.length === 0 ? [{ label: tr('Keine weiteren Branches'), disabled: true, action: () => {} }] : [])
    ])
  }

  // git identity for the avatar in the title bar (reloaded when the settings close)
  let identity = $state.raw<{ name: string; email: string }>({ name: '', email: '' })
  $effect(() => {
    if (settings) return
    unwrap(api.appSettings())
      .then((s) => (identity = s.identity))
      .catch(() => {})
  })
  function meMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    menu = {
      x: r.right - 240,
      y: r.bottom + 4,
      items: [
        { heading: identity.name ? `${identity.name} <${identity.email}>` : tr('Keine Git-Identität eingerichtet') },
        { label: tr('Git-Identität bearbeiten…'), action: () => (settings = 'git') },
        { label: tr('Einstellungen…'), action: () => (settings = 'general') },
        { sep: true },
        { label: (showLeft ? '✓ ' : '\u2003') + tr('Linke Spalte'), action: toggleLeft },
        { label: (showRight ? '✓ ' : '\u2003') + tr('Rechte Spalte'), action: toggleRight }
      ]
    }
  }

  // history filters (shown without graph)
  let hideMerges = $state(false)
  let onlyMine = $state(false)
  const shownCommits = $derived.by(() => {
    let list = searchMode !== 'text' && pickaxeHits ? pickaxeHits : commits
    if (hideMerges) list = list.filter((c) => c.parents.length < 2)
    if (onlyMine) list = list.filter((c) => (identity.email && c.email === identity.email) || (identity.name && c.author === identity.name))
    return list
  })
  function branchFilterMenu(e: MouseEvent) {
    menuBelow(e, [
      { label: (allBranches ? '✓ ' : '\u2003') + tr('Alle Branches'), action: () => (allBranches = true) },
      { label: (!allBranches ? '✓ ' : '\u2003') + tr('Nur aktueller Branch'), action: () => (allBranches = false) }
    ])
  }

  function pullMenu2(e: MouseEvent) {
    openMenu(e, [
      { heading: tr('Pull') },
      { label: tr('Nur Fast-Forward'), action: () => pullNow('ff') },
      { label: tr('Mit Rebase (lokale Commits obendrauf)'), action: () => pullNow('rebase') },
      { label: tr('Mit Merge (Merge-Commit)'), action: () => pullNow('merge') },
      { sep: true },
      { label: tr('Standard in den Einstellungen festlegen…'), action: () => (settings = 'general') }
    ])
  }
  function pushMenu(e: MouseEvent) {
    openMenu(e, [
      { label: tr('Push'), action: pushNow },
      { label: tr('Force-Push (mit Lease)…'), disabled: !current, action: forcePush },
      { sep: true },
      { label: tr('Alle Tags pushen'), disabled: refs.tags.length === 0, action: () => pushTags(null) },
      { sep: true },
      { label: tr('🔍 KI-Review der ungepushten Commits'), action: () => reviewNow('unpushed') }
    ])
  }

  // ---- open in editor, terminal, file manager ------------------------------------------

  const FOLDER_APP = $derived(isMac ? tr('Finder') : api.platform === 'win32' ? tr('Explorer') : tr('Dateimanager'))
  const openEditor = (path?: string) => run(tr('Öffne…'), () => unwrap(api.openInEditor(path)))
  const openTerminal = () => run(tr('Öffne…'), () => unwrap(api.openTerminal()))
  const showFolder = (path?: string) => run(tr('Öffne…'), () => unwrap(api.showInFolder(path)))

  function tabMenu(t: RepoInfo, e: MouseEvent) {
    const isActive = t.path === repo?.path
    openMenu(e, [
      ...(isActive
        ? [
            { label: tr('Im Editor öffnen'), action: () => openEditor() },
            { label: tr('Terminal hier öffnen'), action: openTerminal },
            { label: tr('Im {FOLDER_APP} zeigen', { FOLDER_APP }), action: () => showFolder() },
            { sep: true } as MenuItem
          ]
        : [{ label: tr('Wechseln'), action: () => switchTab(t.path) }, { sep: true } as MenuItem]),
      { label: tr('Pfad kopieren'), action: () => copy(t.path, tr('Pfad')) },
      { label: tr('Tab schließen'), action: () => closeTab(t.path) }
    ])
  }

  // ---- .gitignore and LFS for new files ---------------------------------------------------

  function ignoreItems(path: string): MenuItem[] {
    const name = path.split('/').pop() ?? path
    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : ''
    const ext = /\.[^./]+$/.exec(name)?.[0]
    const ign = (pattern: string) =>
      run(tr('Ignoriere…'), () => unwrap(api.ignore(pattern)), tr('„{pattern}“ in .gitignore eingetragen', { pattern }))
    const items: MenuItem[] = [
      { heading: tr('Zu .gitignore hinzufügen') },
      { label: tr('Diese Datei (/{path})', { path }), action: () => ign(`/${path}`) }
    ]
    if (ext) items.push({ label: tr('Alle *{ext}-Dateien', { ext }), action: () => ign(`*${ext}`) })
    if (dir) items.push({ label: tr('Ordner {dir}', { dir }), action: () => ign(`/${dir}`) })
    if (lfs?.installed && ext)
      items.push(
        { sep: true },
        {
          label: tr('*{ext} mit Git LFS verfolgen', { ext }),
          action: () => run(tr('LFS…'), () => unwrap(api.lfsTrack(`*${ext}`)), tr('*{ext} wird mit LFS verfolgt', { ext }))
        }
      )
    return items
  }

  // ---- bisect ------------------------------------------------------------------------------

  const bisect = $derived(status?.bisect ?? null)
  const bisectStart = (bad: string, good?: string) =>
    run(
      tr('Bisect…'),
      () => unwrap(api.bisectStart(bad, good)),
      good ? tr('Bisect gestartet – teste den ausgecheckten Commit') : tr('Bisect gestartet – markiere jetzt einen guten Commit')
    )
  const MARK = $derived({ good: tr('gut'), bad: tr('schlecht'), skip: tr('übersprungen') } as const)
  const bisectMark = (what: 'good' | 'bad' | 'skip', hash?: string) =>
    run(
      tr('Bisect…'),
      () => unwrap(api.bisectMark(what, hash)),
      tr('{p0} als {p1} markiert', { p0: hash ? hash.slice(0, 7) : tr('Commit'), p1: MARK[what] })
    )
  const bisectReset = () => run(tr('Bisect…'), () => unwrap(api.bisectReset()), tr('Bisect beendet'))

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
          reviewResult = {
            summary: tr('Ohne API-Schlüssel nur die lokale Prüfung auf Secrets.'),
            findings: r.findings,
            scope: { kind: 'staged' },
            truncated: false
          }
          setTab('changes')
        }
        return
      }
      reviewResult = r
      activeFinding = null
      if (!showRight) toggleRight()
      setTab('changes')
      if (r.findings.length === 0) toast(tr('KI-Review: nichts gefunden'), true)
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
      file = {
        key: { kind: 'working', staged: true, path: f.path },
        src: { kind: 'working', path: f.path, staged: true, untracked: false }
      }
    } else if (r.scope.from && r.scope.to) {
      fileView = null
      file = {
        key: { kind: 'range', from: r.scope.from, to: r.scope.to, path: f.path },
        src: { kind: 'range', from: r.scope.from, to: r.scope.to, path: f.path }
      }
    }
    focusLine = f.line ? { line: f.line, n: (focusLine?.n ?? 0) + 1 } : null
  }

  async function explainNow(spec: ExplainSpec, title: string) {
    busy = tr('Claude erklärt…')
    try {
      const r = await unwrap(api.aiExplain(spec))
      if (keyOk(r) && 'text' in r)
        textOut = { title, text: r.text, hint: tr('Von Claude geschrieben, aus Commit, Diff und Pull Request – vor dem Verwenden prüfen.') }
    } catch (e) {
      toast((e as Error).message)
    } finally {
      busy = null
    }
  }

  const explainLine = (l: BlameLine, rev: string | null, path: string) =>
    explainNow(
      { kind: 'line', path, line: l.line, hash: l.hash, ...(rev ? { rev } : {}) },
      tr('Was ist hier passiert? {p0}:{line}', { p0: path.split('/').pop(), line: l.line })
    )

  function blameLineMenu(l: BlameLine, rev: string | null, path: string, e: MouseEvent) {
    const zero = /^0+$/.test(l.hash)
    openMenu(e, [
      { heading: zero ? tr('Noch nicht committet') : `${l.hash.slice(0, 7)} · ${l.author}` },
      { label: tr('✨ Was ist hier passiert?'), disabled: zero, action: () => explainLine(l, rev, path) },
      { label: tr('Commit im Verlauf zeigen'), disabled: zero, action: () => selectAndShow(l.hash) },
      { label: tr('SHA kopieren'), disabled: zero, action: () => copy(l.hash, 'SHA') },
      { label: tr('Zeile kopieren'), action: () => copy(l.text, tr('Zeile')) }
    ])
  }

  // ---- pull requests ----------------------------------------------------------------------------

  const prBases = $derived.by(() => {
    const names = new Set<string>()
    if (gh?.defaultBranch) names.add(gh.defaultBranch)
    for (const b of refs.branches) if (b.remote && b.name.startsWith('origin/')) names.add(b.name.slice(7))
    for (const b of refs.branches) if (!b.remote) names.add(b.name)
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
    busy = tr('Pull Request…')
    try {
      const created = await unwrap(api.createPullRequest(pr))
      toast(tr('Pull Request #{number} erstellt', { number: created.number }), true, {
        actions: [{ label: tr('Auf GitHub öffnen'), run: () => openUrl(created.url) }]
      })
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

  async function mergeWith(branch: string, mode: MergeMode = 'default') {
    if (!(await confirmConflicts('merge', branch, undefined, tr('Trotzdem mergen')))) return false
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
      onSubmit: (msg) => run('Stash…', () => unwrap(api.stash(msg, { stagedOnly: true })), 'Gestagte Änderungen gestasht')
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
      onSubmit: (name) => run('Stash Branch…', () => unwrap(api.stashBranch(index, name)), `Branch ${name} aus Stash erstellt`)
    }
  }

  function stashMenu(index: number, message: string, e: MouseEvent) {
    openMenu(e, [
      { heading: `stash@{${index}} · ${message.slice(0, 40)}` },
      { label: 'Vorschau öffnen', action: () => openStashView(index) },
      { sep: true },
      { label: 'Anwenden (behalten)', action: () => run('Stash…', () => unwrap(api.stashApply(index, false)), 'Stash angewendet') },
      {
        label: 'Anwenden & entfernen (Pop)',
        action: () => run('Stash…', () => unwrap(api.stashApply(index, true)), 'Stash angewendet und entfernt')
      },
      { label: 'Neuen Branch aus Stash erstellen…', action: () => stashBranchPrompt(index) },
      { sep: true },
      { label: 'Verwerfen…', danger: true, action: () => dropStash(index) }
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
          const ok = await api.confirm(
            `Remote „${name}“ entfernen?`,
            'Die Remote-Konfiguration wird aus .git/config entfernt.',
            'Entfernen'
          )
          if (ok) run('Remote…', () => unwrap(api.remoteRemove(name)), `Remote ${name} entfernt`)
        }
      }
    ])
  }

  // ---- command palette --------------------------------------------------------------

  const commands = $derived.by((): Command[] => {
    const A = tr('Aktion')
    const list: Command[] = [
      { group: A, label: tr('Repository öffnen…'), run: () => openRepo(() => unwrap(api.openDialog())) },
      { group: A, label: 'Neues Repository initialisieren (git init)…', run: initRepo },
      { group: A, label: tr('Repository klonen…'), run: clone },
      { group: A, label: tr('Neuer Tab (Startseite)'), run: newTab }
    ]
    if (repo) {
      list.push(
        {
          group: A,
          label: showLeft ? tr('Linkes Panel ausblenden') : tr('Linkes Panel einblenden'),
          hint: isMac ? '⌘B' : tr('Strg+B'),
          run: toggleLeft
        },
        {
          group: A,
          label: showRight ? tr('Rechtes Panel ausblenden') : tr('Rechtes Panel einblenden'),
          hint: isMac ? '⌥⌘B' : tr('Strg+Alt+B'),
          run: toggleRight
        },
        { group: A, label: tr('Fetch'), hint: tr('alle Remotes'), run: fetchNow },
        { group: A, label: tr('Pull'), hint: PULL_LABEL[prefs.pullMode], run: () => pullNow() },
        { group: A, label: tr('Pull mit Rebase'), run: () => pullNow('rebase') },
        { group: A, label: tr('Pull mit Merge'), run: () => pullNow('merge') },
        { group: A, label: tr('Push'), run: pushNow },
        { group: A, label: tr('Force-Push (mit Lease)…'), run: forcePush },
        { group: A, label: tr('Alle Tags pushen'), run: () => pushTags(null) },
        { group: A, label: tr('Im Editor öffnen'), hint: repo.name, run: () => openEditor() },
        { group: A, label: tr('Terminal öffnen'), hint: repo.name, run: openTerminal },
        { group: A, label: tr('Im {FOLDER_APP} zeigen', { FOLDER_APP }), hint: repo.name, run: () => showFolder() },
        { group: A, label: tr('KI-Review der gestagten Änderungen'), run: () => reviewNow('staged') },
        { group: A, label: tr('KI-Review der ungepushten Commits'), hint: tr('vor dem Push'), run: () => reviewNow('unpushed') },
        {
          group: A,
          label: searchMode === 'text' ? tr('Code-Suche: wann kam ein Text rein oder raus?') : tr('Normale Suche'),
          hint: tr('git log -S'),
          run: () => (searchMode = searchMode === 'text' ? 'string' : 'text')
        },
        { group: A, label: tr('Neuer Branch…'), run: newBranch },
        { group: A, label: tr('Änderungen stashen…'), run: stash },
        { group: A, label: 'Nur gestagte Änderungen stashen…', run: stashStagedOnly },
        { group: A, label: tr('Einstellungen…'), hint: isMac ? '⌘,' : tr('Strg+,'), run: () => (settings = 'general') },
        { group: A, label: tr('Tastenkürzel'), hint: '?', run: () => (shortcuts = true) },
        { group: A, label: tr('Meldungen anzeigen'), run: () => showLog(true) },
        {
          group: A,
          label: prefs.density === 'compact' ? tr('Normale Zeilenhöhe') : tr('Kompakte Zeilen'),
          run: () => setPref('density', prefs.density === 'compact' ? 'comfortable' : 'compact')
        },
        { group: A, label: 'Repository-Einstellungen & Remotes…', hint: 'Autor, Signierung, Remotes', run: () => (configOpen = true) },
        {
          group: A,
          label: tr('Zeitmaschine (Reflog)'),
          hint: tr('verlorene Commits und gelöschte Branches'),
          run: () => (reflogOpen = true)
        },
        {
          group: A,
          label: tr('Sicherheitsnetz (Operation-Log)'),
          hint: tr('persistente Snapshots inkl. Arbeitsverzeichnis'),
          run: () => (snapshotsOpen = true)
        },
        { group: A, label: tr('Stacked Branches'), hint: tr('1-Klick-Restack & Stack-Push'), run: () => (stacksOpen = true) },
        { group: A, label: 'Patch-Datei anwenden (git apply)…', run: () => applyPatchFile(false) },
        { group: A, label: 'Patch-Datei als Commit importieren (git am)…', run: () => applyPatchFile(true) },
        { group: A, label: tr('Rückgängig'), hint: status?.undo ?? tr('nichts'), run: () => status?.undo && undo() },
        { group: A, label: tr('Änderungen in Commits aufteilen (KI)'), run: aiSplit },
        { group: A, label: tr('Änderungen anzeigen'), run: () => setTab('changes') },
        { group: A, label: tr('Neuer Worktree…'), run: () => addWorktree() },
        { group: A, label: tr('Worktree-Übersicht'), hint: tr('Status aller Worktrees'), run: () => (worktreesOpen = true) },
        {
          group: A,
          label: autoFetch ? tr('Automatischen Fetch ausschalten') : tr('Automatischen Fetch einschalten'),
          run: toggleAutoFetch
        },
        { group: A, label: tr('Tab schließen: {name}', { name: repo.name }), run: () => closeTab(repo!.path) }
      )
      if (submodules.length) list.push({ group: A, label: tr('Submodule aktualisieren'), run: updateSubmodules })
      if (lfs?.installed && lfs.patterns.length)
        list.push({ group: A, label: tr('LFS-Dateien laden'), hint: tr('git lfs pull'), run: lfsPull })
      if (bisect) {
        list.push(
          { group: tr('Bisect'), label: tr('Aktuellen Commit als gut markieren'), run: () => bisectMark('good') },
          { group: tr('Bisect'), label: tr('Aktuellen Commit als schlecht markieren'), run: () => bisectMark('bad') },
          { group: tr('Bisect'), label: tr('Aktuellen Commit überspringen'), run: () => bisectMark('skip') },
          { group: tr('Bisect'), label: tr('Bisect beenden'), run: bisectReset }
        )
      } else
        list.push({ group: A, label: tr('Bisect starten: HEAD ist schlecht'), hint: tr('Fehlersuche'), run: () => bisectStart('HEAD') })
      if (current && commits.length)
        list.push({
          group: A,
          label: tr('Branch „{current}“ zusammenfassen (KI)', { current }),
          run: () => aiSummarize({ kind: 'branch', branch: current! }, `Zusammenfassung: ${current}`)
        })
      if (current) list.push({ group: A, label: tr('Pull Request erstellen…'), hint: 'PR', run: () => (prOpen = true) })
      list.push(
        localChecks.run?.running
          ? { group: A, label: tr('Lokale Checks anzeigen'), hint: tr('läuft'), run: openChecks }
          : {
              group: A,
              label: tr('Lokale Checks ausführen'),
              hint: tr('Tests auf diesem Rechner statt in GitHub Actions'),
              run: () => (localChecks.info?.checks?.length ? startChecks() : openChecks())
            }
      )
      if (ship?.running)
        list.push({
          group: A,
          label: tr('Claude-Code-Verlauf anzeigen ({cmd})', { cmd: shipLabel(ship.command) }),
          hint: ship.status ?? '',
          run: () => openShip(null)
        })
      else {
        list.push(
          { group: A, label: tr('Ship mit Claude Code (/ship)…'), hint: tr('committen, pushen, PR betreuen'), run: () => openShip('ship') },
          {
            group: A,
            label: tr('Pull Request mit Claude Code betreuen (/steward)…'),
            hint: tr('CI, Konflikte, Kommentare'),
            run: () => openShip('steward')
          },
          {
            group: A,
            label: tr('CI mit Claude Code reparieren…'),
            hint: tr('fehlgeschlagenen Check beheben'),
            run: () => openShip('fixci')
          }
        )
        if (ship) {
          list.push({
            group: A,
            label: tr('Letzten Claude-Code-Verlauf anzeigen ({cmd})', { cmd: shipLabel(ship.command) }),
            run: () => openShip(null)
          })
          if (ship.sessionId)
            list.push({
              group: A,
              label: tr('Claude-Code-Lauf im Terminal fortsetzen'),
              hint: 'claude --resume',
              run: resumeShipInTerminal
            })
        }
      }
      if (gh) {
        list.push({ group: A, label: tr('Repository auf GitHub öffnen'), run: () => openUrl(gh!.url) })
        if (gh.current)
          list.push({
            group: A,
            label: tr('Pull Request #{number} öffnen', { number: gh.current.number }),
            run: () => openUrl(gh!.current!.url)
          })
        list.push({ group: A, label: tr('GitHub-Token festlegen…'), run: () => (settings = 'github') })
      }
    }
    list.push(
      { group: A, label: tr('Erscheinungsbild: System'), run: () => setTheme('system') },
      { group: A, label: tr('Erscheinungsbild: Hell'), run: () => setTheme('light') },
      { group: A, label: tr('Erscheinungsbild: Dunkel'), run: () => setTheme('dark') },
      { group: A, label: tr('Anthropic-API-Schlüssel festlegen…'), run: () => askAiKey(false) }
    )
    for (const t of tabsInfo.tabs)
      if (t.path !== repo?.path) list.push({ group: tr('Tab'), label: t.name, hint: t.path, run: () => switchTab(t.path) })
    for (const p of recent)
      if (!tabsInfo.tabs.some((t) => t.path === p))
        list.push({ group: tr('Zuletzt'), label: p.split(/[\\/]/).pop() ?? p, hint: p, run: () => openRepo(() => unwrap(api.open(p))) })
    for (const b of refs.branches)
      if (!b.current)
        list.push({ group: b.remote ? tr('Remote') : tr('Branch'), label: b.name, hint: 'auschecken', run: () => checkout(b) })
    for (const t of refs.tags) list.push({ group: tr('Tag'), label: t, hint: 'springen', run: () => jump(t) })
    for (const c of commits.slice(0, 2000))
      list.push({ group: tr('Commit'), label: c.subject, hint: `${c.hash.slice(0, 7)} · ${c.author}`, run: () => selectAndShow(c.hash) })
    if (status)
      for (const f of [...status.unstaged, ...status.staged])
        list.push({ group: tr('Datei'), label: f.path, hint: tr('Historie'), run: () => openFileView(f.path, 'history') })
    return list
  })

  const updateSubmodules = () => run(tr('Submodule…'), () => unwrap(api.updateSubmodules()), tr('Submodule aktualisiert'))
  const lfsPull = () => run(tr('LFS…'), () => unwrap(api.lfsPull()), tr('LFS-Dateien geladen'))

  // ---- context menus -----------------------------------------------------------

  const copy = (text: string, what: string) => run(tr('Kopiere…'), () => unwrap(api.copy(text)), `${what} kopiert`)
  const rewriting = $derived(!!status?.operation)

  /** ⚙ in the status bar: settings, appearance, row height and shortcuts in one place */
  function gearMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const mark = (on: boolean) => (on ? '✓ ' : '\u2003')
    menu = {
      x: r.left,
      y: r.top - 4,
      items: [
        { label: tr('Einstellungen…'), action: () => (settings = 'general') },
        { sep: true },
        { heading: tr('Erscheinungsbild') },
        ...(['system', 'light', 'dark'] as const).map((m) => ({
          label: mark(theme.mode === m) + THEME_LABEL[m],
          action: () => setTheme(m)
        })),
        { sep: true },
        {
          label: mark(prefs.density === 'compact') + tr('Kompakte Zeilen'),
          action: () => setPref('density', prefs.density === 'compact' ? 'comfortable' : 'compact')
        },
        { label: tr('Tastenkürzel…'), action: () => (shortcuts = true) }
      ]
    }
  }

  function openMenu(e: MouseEvent, items: MenuItem[]) {
    e.preventDefault()
    menu = { x: e.clientX, y: e.clientY, items }
  }

  async function resetTo(c: Commit, mode: ResetMode) {
    const target = current ?? 'HEAD'
    if (mode === 'hard') {
      const ok = await api.confirm(
        tr('„{target}“ hart auf {p0} zurücksetzen?', { target, p0: c.hash.slice(0, 7) }),
        tr('Alle nicht committeten Änderungen gehen verloren. Commits danach lassen sich mit „Rückgängig“ zurückholen.'),
        tr('Zurücksetzen')
      )
      if (!ok) return
    }
    run(tr('Reset…'), () => unwrap(api.reset(c.hash, mode)), tr('{target} auf {p0} zurückgesetzt', { target, p0: c.hash.slice(0, 7) }))
  }

  function commitMenu(c: Commit, e: MouseEvent) {
    if (multi.length > 1 && multi.includes(c.hash)) {
      openMenu(e, [
        { heading: tr('{n} Commits', { n: multi.length }) },
        { label: tr('Alle in „{p0}“ cherry-picken', { p0: current ?? 'HEAD' }), disabled: rewriting || !multiRange, action: pickMany },
        { label: tr('Alle revertieren…'), disabled: rewriting || !multiRange, action: revertMany },
        { label: tr('Zusammenfassen…'), disabled: rewriting || !canSquash, action: squashMany },
        { sep: true },
        { label: tr('SHAs kopieren'), action: () => copy((multiRange?.sorted ?? multi).join('\n'), 'SHAs') },
        { label: tr('Auswahl aufheben'), action: () => (multi = []) }
      ])
      return
    }
    onSelectCommit(c.hash)
    const short = c.hash.slice(0, 7)
    const target = current ?? 'HEAD'
    const branchesHere = refs.branches.filter((b) => !b.remote && !b.current && b.commit && c.hash.startsWith(b.commit))
    const items: MenuItem[] = [
      ...branchesHere.map((b) => ({ label: tr('Branch „{name}“ auschecken', { name: b.name }), action: () => checkout(b) })),
      {
        label: tr('Diesen Commit auschecken (detached)'),
        action: () => run(tr('Checkout…'), () => unwrap(api.checkoutCommit(c.hash)), tr('{short} ausgecheckt', { short }))
      },
      {
        label: tr('Branch hier erstellen…'),
        action: () =>
          (prompt = {
            title: tr('Neuer Branch bei {short}', { short }),
            placeholder: tr('z. B. fix/problem'),
            okLabel: tr('Erstellen'),
            checkbox: tr('Direkt auschecken'),
            onSubmit: (name, co) =>
              run(tr('Branch…'), () => unwrap(api.createBranch(name, co, c.hash)), tr('Branch {name} erstellt', { name }))
          })
      },
      {
        label: tr('Tag hier erstellen…'),
        action: () =>
          (prompt = {
            title: tr('Tag bei {short}', { short }),
            placeholder: 'z. B. v1.2.0',
            okLabel: tr('Tag erstellen'),
            ...(hasRemote ? { checkbox: tr('Direkt pushen'), checkboxDefault: false } : {}),
            onSubmit: (name, push) =>
              name &&
              run(
                tr('Tag…'),
                async () => {
                  await unwrap(api.createTag(name, c.hash, ''))
                  if (hasRemote && push) await unwrap(api.pushTags(name))
                },
                hasRemote && push ? tr('Tag {name} erstellt und gepusht', { name }) : tr('Tag {name} erstellt', { name })
              )
          })
      },
      { sep: true },
      {
        label: tr('Cherry-Pick in „{target}“', { target }),
        disabled: rewriting,
        action: async () =>
          (await confirmConflicts('cherry-pick', c.hash, undefined, tr('Trotzdem übernehmen'))) &&
          run(tr('Cherry-Pick…'), () => unwrap(api.cherryPick(c.hash)), tr('{short} übernommen', { short }))
      },
      {
        label: tr('Commit revertieren'),
        disabled: rewriting,
        action: () => run(tr('Revert…'), () => unwrap(api.revert(c.hash)), `${short} revertiert`)
      },
      { label: tr('Interaktiv rebasen ab hier…'), disabled: rewriting || !current, action: () => startRebase(c) },
      { sep: true },
      { label: 'Für Vergleich merken', action: () => ((compareMark = c.hash), toast(`${short} für Vergleich gemerkt`, true)) },
      ...(compareMark && compareMark !== c.hash
        ? [{ label: `Vergleichen mit ${shortRef(compareMark)}`, action: () => openCompare(compareMark!, c.hash, false) }]
        : []),
      ...(current ? [{ label: `Mit „${current}“ vergleichen`, action: () => openCompare(c.hash, 'HEAD', false) }] : []),
      { sep: true },
      { heading: tr('„{target}“ hierher zurücksetzen', { target }) },
      { label: tr('Soft – Änderungen bleiben gestaged'), disabled: rewriting, action: () => resetTo(c, 'soft') },
      { label: tr('Mixed – Änderungen bleiben im Arbeitsverzeichnis'), disabled: rewriting, action: () => resetTo(c, 'mixed') },
      { label: tr('Hard – Änderungen verwerfen…'), danger: true, disabled: rewriting, action: () => resetTo(c, 'hard') },
      { sep: true },
      { label: 'Als .patch exportieren…', action: () => exportPatch(c.hash) },
      { label: tr('SHA kopieren'), action: () => copy(c.hash, 'SHA') },
      { label: tr('Nachricht kopieren'), action: () => copy(c.subject, tr('Nachricht')) },
      { sep: true },
      {
        label: tr('✨ Was ist hier passiert?'),
        action: () => explainNow({ kind: 'commit', hash: c.hash }, tr('Was ist in {short} passiert?', { short }))
      },
      {
        label: tr('✨ Änderungen seit hier zusammenfassen'),
        action: () => aiSummarize({ kind: 'since', from: c.hash }, tr('Zusammenfassung seit {short}', { short }))
      },
      { sep: true },
      ...(bisect
        ? [
            { heading: tr('Bisect') },
            { label: tr('Als gut markieren (Fehler noch nicht da)'), action: () => bisectMark('good', c.hash) },
            { label: tr('Als schlecht markieren (Fehler da)'), action: () => bisectMark('bad', c.hash) },
            { label: tr('Überspringen (nicht testbar)'), action: () => bisectMark('skip', c.hash) }
          ]
        : [
            { heading: tr('Fehlersuche (Bisect)') },
            { label: tr('Hier ist der Fehler – Bisect starten'), disabled: rewriting, action: () => bisectStart(c.hash) },
            {
              label: tr('Hier war noch alles gut – Bisect bis HEAD starten'),
              disabled: rewriting || !!c.refs.some((r) => r === 'HEAD' || r.startsWith('HEAD -> ')),
              action: () => bisectStart('HEAD', c.hash)
            }
          ]),
      ...(gh ? [{ label: tr('Auf GitHub öffnen'), action: () => openUrl(`${gh!.url}/commit/${c.hash}`) }] : [])
    ]
    openMenu(e, items)
  }

  function branchMenu(b: BranchInfo, e: MouseEvent) {
    const items: MenuItem[] = []
    if (!b.current) {
      items.push({ label: b.remote ? tr('Als lokalen Branch auschecken') : tr('Auschecken'), action: () => checkout(b) })
      if (current) {
        items.push(
          {
            label: tr('„{name}“ in „{current}“ mergen', { name: b.name, current }),
            disabled: rewriting,
            action: () => mergeWith(b.name, 'default')
          },
          { label: `„${b.name}“ mergen (Merge-Commit / --no-ff)`, disabled: rewriting, action: () => mergeWith(b.name, 'no-ff') },
          { label: `„${b.name}“ als Squash-Merge`, disabled: rewriting, action: () => mergeWith(b.name, 'squash') },
          {
            label: tr('„{current}“ auf „{name}“ rebasen', { current, name: b.name }),
            disabled: rewriting,
            action: async () =>
              (await confirmConflicts('rebase', b.name, undefined, tr('Trotzdem rebasen'))) &&
              run(tr('Rebase…'), () => unwrap(api.rebase(b.name)), tr('{current} auf {name} rebased', { current, name: b.name }))
          },
          { label: tr('Konflikte mit aktuellem Branch prüfen'), action: () => showConflictCheck(b.name, current) }
        )
      }
      items.push({ sep: true })
    }
    items.push({
      label: tr('Neuer Branch von hier…'),
      action: () =>
        (prompt = {
          title: tr('Neuer Branch von {name}', { name: b.name }),
          placeholder: tr('z. B. feature/neues-feature'),
          okLabel: tr('Erstellen'),
          checkbox: tr('Direkt auschecken'),
          onSubmit: (name, co) =>
            run(tr('Branch…'), () => unwrap(api.createBranch(name, co, b.name)), tr('Branch {name} erstellt', { name }))
        })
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
          label: tr('Umbenennen…'),
          action: () =>
            (prompt = {
              title: tr('Branch „{name}“ umbenennen', { name: b.name }),
              placeholder: tr('Neuer Name'),
              okLabel: tr('Umbenennen'),
              initial: b.name,
              onSubmit: (name) =>
                name !== b.name && run(tr('Umbenennen…'), () => unwrap(api.renameBranch(b.name, name)), tr('Umbenannt in {name}', { name }))
            })
        },
        { label: tr('Löschen…'), danger: true, disabled: b.current, action: () => deleteBranch(b) }
      )
      if (!b.current) items.push({ label: tr('Als Worktree auschecken…'), action: () => addWorktree(b.name) })
    } else {
      items.push({
        label: tr('Auf dem Remote löschen…'),
        danger: true,
        action: async () => {
          const ok = await api.confirm(
            tr('„{name}“ auf dem Remote löschen?', { name: b.name }),
            tr('Der Branch verschwindet für alle. Lokale Branches bleiben erhalten.'),
            tr('Löschen')
          )
          if (ok) run(tr('Lösche…'), () => unwrap(api.deleteRemoteBranch(b.name)), tr('{name} gelöscht', { name: b.name }))
        }
      })
    }
    items.push(
      { sep: true },
      { label: tr('✨ Branch zusammenfassen'), action: () => aiSummarize({ kind: 'branch', branch: b.name }, `Zusammenfassung: ${b.name}`) }
    )
    const pr = gh?.pulls.find((p) => p.branch === (b.remote ? b.name.replace(/^[^/]+\//, '') : b.name))
    if (pr) items.push({ label: tr('Pull Request #{number} öffnen', { number: pr.number }), action: () => openUrl(pr.url) })
    items.push({ label: tr('Name kopieren'), action: () => copy(b.name, tr('Name')) })
    openMenu(e, items)
  }

  function tagMenu(t: string, e: MouseEvent) {
    openMenu(e, [
      { label: tr('Zum Commit springen'), action: () => jump(t) },
      { label: 'Für Vergleich merken', action: () => ((compareMark = t), toast(`Tag ${t} für Vergleich gemerkt`, true)) },
      ...(compareMark && compareMark !== t
        ? [{ label: `Vergleichen mit ${shortRef(compareMark)}`, action: () => openCompare(compareMark!, t, false) }]
        : []),
      { label: tr('Name kopieren'), action: () => copy(t, tr('Name')) },
      { sep: true },
      { label: tr('Tag pushen'), disabled: !hasRemote, action: () => pushTags(t) },
      { sep: true },
      {
        label: tr('Tag löschen (lokal)…'),
        danger: true,
        action: async () => {
          const ok = await api.confirm(
            tr('Tag „{t}“ löschen?', { t }),
            tr('Nur lokal – ein bereits gepushter Tag bleibt auf dem Remote.'),
            tr('Löschen')
          )
          if (ok) run(tr('Lösche…'), () => unwrap(api.deleteTag(t)), tr('Tag {t} gelöscht', { t }))
        }
      },
      {
        label: tr('Tag auf dem Remote löschen…'),
        danger: true,
        disabled: !hasRemote,
        action: async () => {
          const ok = await api.confirm(
            tr('Tag „{t}“ auf dem Remote löschen?', { t }),
            tr('Der Tag verschwindet für alle; der lokale Tag bleibt.'),
            tr('Löschen')
          )
          if (ok) run(tr('Lösche…'), () => unwrap(api.deleteRemoteTag(t)), tr('Tag {t} auf dem Remote gelöscht', { t }))
        }
      }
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
            label: tr('Commit {short} in „{target}“ übernehmen (Cherry-pick)', { short, target }),
            disabled: rewriting,
            action: async () =>
              (await confirmConflicts('cherry-pick', src.hash, target, tr('Trotzdem übernehmen'))) &&
              run(
                tr('Cherry-Pick…'),
                () => unwrap(api.cherryPickTo(src.hash, target)),
                tr('{short} in {target} übernommen', { short, target })
              )
          }
        ]
      }
      return
    }
    const mergeIntoOk = () => confirmConflicts('merge', src.name, target, tr('Trotzdem mergen'))
    const items: MenuItem[] = [
      { heading: `${src.name} → ${target}` },
      {
        label: tr('„{name}“ in „{target}“ mergen', { name: src.name, target }),
        disabled: rewriting,
        action: async () =>
          (await mergeIntoOk()) &&
          run(
            tr('Merge…'),
            () => unwrap(api.mergeInto(src.name, target, 'default')),
            tr('{name} in {target} gemergt', { name: src.name, target })
          )
      },
      {
        label: `„${src.name}“ in „${target}“ mergen (--no-ff)`,
        disabled: rewriting,
        action: async () =>
          (await mergeIntoOk()) &&
          run(tr('Merge…'), () => unwrap(api.mergeInto(src.name, target, 'no-ff')), `${src.name} mit Merge-Commit in ${target} gemergt`)
      },
      {
        label: `„${src.name}“ in „${target}“ als Squash-Merge`,
        disabled: rewriting,
        action: async () =>
          (await mergeIntoOk()) &&
          run(
            'Squash-Merge…',
            () => unwrap(api.mergeInto(src.name, target, 'squash')),
            `${src.name} als Squash-Merge in ${target} gestaged`
          )
      }
    ]
    if (!src.remote) {
      items.push({
        label: tr('„{name}“ auf „{target}“ rebasen', { name: src.name, target }),
        disabled: rewriting,
        action: async () =>
          (await confirmConflicts('rebase', target, src.name, tr('Trotzdem rebasen'))) &&
          run(tr('Rebase…'), () => unwrap(api.rebaseOnto(src.name, target)), tr('{name} auf {target} rebased', { name: src.name, target }))
      })
    }
    menu = { x: e.clientX, y: e.clientY, items }
  }

  async function dropStash(i: number) {
    const ok = await api.confirm(tr('Stash {i} verwerfen?', { i }), tr('Das kann nicht rückgängig gemacht werden.'), tr('Verwerfen'))
    if (ok) run(tr('Stash…'), () => unwrap(api.stashDrop(i)))
  }
</script>

{#snippet tabStrip()}
  <TabStrip
    tabs={tabsInfo.tabs}
    active={repo?.path ?? null}
    {status}
    onSwitch={switchTab}
    onClose={closeTab}
    onNew={newTab}
    onTabMenu={tabMenu}
    onRepoMenu={repoMenu}
    onBranchMenu={branchSwitchMenu}
  />
{/snippet}

<div class="app">
  {#if !repo}
    <div class="titlebar" class:mac={isMac}>
      {#if tabsInfo.tabs.length > 0}{@render tabStrip()}{/if}
      <div class="spacer"></div>
      <ProgressPill {progress} onCancel={() => api.cancelRemote()} />
    </div>
    <WelcomeScreen
      {recent}
      {recentInfo}
      busy={!!busy}
      {isMac}
      onOpenDialog={() => openRepo(() => unwrap(api.openDialog()))}
      onInit={initRepo}
      onClone={clone}
      onOpen={(p) => openRepo(() => unwrap(api.open(p)))}
      onDrop={dropFolder}
    />
  {:else}
    <TitleBar
      tabs={tabStrip}
      {isMac}
      {status}
      {gh}
      {canCreatePr}
      {busy}
      {progress}
      {hasRemote}
      {changeCount}
      {syncDue}
      {syncLabel}
      {identity}
      {ship}
      checks={localChecks.run}
      onChecks={openChecks}
      onShip={() => openShip(ship ? null : 'ship')}
      onShipMenu={shipMenu}
      onOpenUrl={openUrl}
      onCreatePr={() => (prOpen = true)}
      onPalette={() => (palette = true)}
      onCancelRemote={() => api.cancelRemote()}
      onUndo={undo}
      onNewBranch={newBranch}
      onStash={stash}
      onSync={syncNow}
      onSyncMenu={syncMenu}
      onMeMenu={meMenu}
    />

    {#if status?.operation}
      <MergeCockpit
        operation={status.operation}
        overview={mergeInfo}
        conflicted={status.conflicted}
        current={conflict}
        busy={!!busy}
        onOpen={openConflict}
        onApplyTrivial={() => applyTrivial()}
        resolving={ship?.running && ship.command === 'resolve' ? (ship.status ?? tr('Claude Code löst die Konflikte…')) : null}
        onResolveAll={() => startShip('resolve')}
        onShowRun={() => openShip(null)}
        onAbort={abortOp}
        onContinue={continueOp}
        check={mergeCheck}
        onCheck={runMergeCheck}
        onShowCheck={showMergeCheck}
        onEnableRerere={enableRerere}
      />
    {/if}

    {#if bisect}
      <BisectBar
        {bisect}
        foundSubject={commits.find((c) => c.hash === bisect.found)?.subject ?? ''}
        busy={!!busy}
        onShow={selectAndShow}
        onExplain={(h) => explainNow({ kind: 'commit', hash: h }, tr('Was ist in {p0} passiert?', { p0: h.slice(0, 7) }))}
        onMark={(what) => bisectMark(what)}
        onReset={bisectReset}
      />
    {/if}

    <div class="main" style:grid-template-columns={mainCols}>
      {#if showLeft}
        <Sidebar
          onReflog={() => (reflogOpen = true)}
          onHistory={showHistory}
          historyOn={tab === 'commit' && !compareSpec && !stashView}
          onCompare={compareMenu}
          compareOn={!!compareSpec}
          ci={gh?.checks && gh.checks.state !== 'none' ? gh.checks : null}
          onCi={(url) => openUrl(url)}
          onSnapshots={() => (snapshotsOpen = true)}
          onStacks={() => (stacksOpen = true)}
          {refs}
          {changeCount}
          {tab}
          onTab={setTab}
          onCheckout={checkout}
          onNewBranch={newBranch}
          onMerge={merge}
          onDeleteBranch={deleteBranch}
          onJump={jump}
          onStashApply={(i, pop) =>
            run(tr('Stash…'), () => unwrap(api.stashApply(i, pop)), pop ? tr('Stash angewendet und entfernt') : tr('Stash angewendet'))}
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
          onWorktrees={() => (worktreesOpen = true)}
          onUpdateSubmodules={updateSubmodules}
          onPull={(pr) => (prReview = pr.number)}
          onPullMenu={pullMenu}
          {lfs}
          onLfsPull={lfsPull}
        />
      {/if}

      <section class="hist">
        <HistoryHeader
          count={shownCommits.length}
          limit={LOG_LIMIT}
          {allBranches}
          {current}
          {identity}
          {pickaxeBusy}
          hits={pickaxeHits?.length ?? null}
          bind:hideMerges
          bind:onlyMine
          bind:filter
          bind:searchMode
          onBranchFilter={branchFilterMenu}
        />
        {#if news}
          <WhatsNewBar
            {news}
            known={newsKnown}
            onShow={selectAndShow}
            onSummarize={() => aiSummarize({ kind: 'news' }, tr('Neu seit deinem letzten Blick'))}
            onSeen={seenNow}
          />
        {/if}
        <History
          fresh={freshSet}
          commits={shownCommits}
          filter={searchMode === 'text' ? filter : ''}
          flat={(searchMode !== 'text' && !!pickaxeHits) || hideMerges || onlyMine}
          working={status && changeCount > 0
            ? { staged: status.staged.length, changed: status.unstaged.length + status.conflicted.length }
            : null}
          workingOn={tab === 'changes'}
          onWorking={() => setTab('changes')}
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
          onCheckoutBranch={(b) => checkout({ name: b.name, remote: b.remote, current: false, commit: '' })}
        />
        {#if conflict}
          <div class="diff-overlay">
            {#key `${conflictLoad}-${resolveRun}`}
              <ConflictView
                path={conflict}
                load={() => unwrap(api.readFile(conflict!))}
                loadStages={() => unwrap(api.conflictStages(conflict!))}
                onSave={(content, note) =>
                  run(tr('Speichere…'), () => unwrap(api.saveResolved(conflict!, content, note)), tr('Konflikt gelöst'))}
                onTake={(side) => resolve(conflict!, side)}
                onClose={() => (conflict = null)}
                loadContext={() => unwrap(api.conflictContext(conflict!))}
                prUrl={(n) => (gh?.url ? `${gh.url}/pull/${n}` : null)}
                onOpenUrl={openUrl}
                onNextFile={() => nextConflict(conflict)}
                onRegenerate={() => regenerateLock(conflict!)}
                resolvedBy={ship?.command === 'resolve' ? 'Claude Code' : tr('einem anderen Programm')}
                reused={!!mergeInfo?.files.find((f) => f.path === conflict)?.reused}
                onRestore={async () => {
                  const p = conflict!
                  if (await run(tr('Stelle wieder her…'), () => unwrap(api.restoreConflict(p)), tr('Konfliktmarker wiederhergestellt')))
                    conflictLoad++
                }}
                onSuggest={() => aiConflict(conflict!)}
                onSuggestBlock={async (ours, theirs, base) => {
                  try {
                    const res = await unwrap(api.aiResolveConflictBlock(conflict!, ours, theirs, base))
                    if ('needKey' in res) {
                      askAiKey(res.invalid)
                      return null
                    }
                    return res.text
                  } catch (e) {
                    showError(e, () => {}, tr('KI-Vorschlag'))
                    return null
                  }
                }}
              />
            {/key}
          </div>
        {:else if prReview !== null}
          <div class="diff-overlay">
            <PrReviewView
              prNumber={prReview}
              loadDetails={(n) => unwrap(api.pullDetails(n))}
              loadFailedChecks={(sha) => unwrap(api.failedChecks(sha))}
              onAddComment={async (n, body, opts) => {
                try {
                  const c = await unwrap(api.addPullComment(n, body, opts))
                  toast(tr('Kommentar gesendet'), true)
                  return c
                } catch (e) {
                  showError(e, () => {}, tr('Kommentar'))
                  return null
                }
              }}
              onSubmitReview={async (n, ev, body) =>
                run(tr('Review senden…'), () => unwrap(api.submitPullReview(n, ev, body)), tr('Review gesendet'))}
              onDiagnoseCi={async (logs) => {
                try {
                  const res = await unwrap(api.aiDiagnoseCi(logs))
                  if ('needKey' in res) {
                    askAiKey(res.invalid)
                    return null
                  }
                  return res.text
                } catch (e) {
                  showError(e, () => {}, tr('KI-Diagnose'))
                  return null
                }
              }}
              onCheckoutBranch={(branch) => {
                const b =
                  refs.branches.find((x) => !x.remote && x.name === branch) ??
                  refs.branches.find((x) => x.remote && x.name.endsWith('/' + branch))
                if (b) checkout(b)
                else run(tr('Checkout…'), () => unwrap(api.checkout(branch, false)), tr('Auf {name} gewechselt', { name: branch }))
              }}
              {ship}
              onOpenShip={() => openShip(null)}
              onOpenUrl={openUrl}
              onClose={() => (prReview = null)}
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
              onApply={(i, pop) =>
                run('Stash…', () => unwrap(api.stashApply(i, pop)), pop ? 'Stash angewendet und entfernt' : 'Stash angewendet')}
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
              expanded={fullContext}
              onExpand={(v) => (fullContext = v)}
              title={file.key.path}
              subtitle={diffSubtitle}
              {diff}
              loading={diffLoading}
              {stageMode}
              onPatch={applyPatch}
              onClose={() => (file = null)}
              onFileView={file.key.kind === 'working' && file.src.kind === 'working' && file.src.untracked
                ? undefined
                : (mode) => openFileView(file!.key.path, mode)}
              onEditor={file.key.kind === 'working' ? () => openEditor(file!.key.path) : undefined}
              notes={diffNotes}
              focus={diffNotes.length ? focusLine : null}
              ignoreWhitespace={diffIgnoreWs}
              onToggleWhitespace={() => (diffIgnoreWs = !diffIgnoreWs)}
              contextLines={diffContext}
              onExpandContext={() => (diffContext = diffContext >= 200 ? 3 : diffContext + 20)}
            />
          </div>
        {/if}
      </section>

      {#if showRight}
        <section class="detail">
          <div class="tabs">
            <button class:on={tab === 'changes'} onclick={() => setTab('changes')}>
              {tr('Änderungen')}{#if changeCount > 0}<span class="badge">{changeCount}</span>{/if}
            </button>
            <button class:on={tab === 'commit'} onclick={() => setTab('commit')}>{tr('Commit-Details')}</button>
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
              repoPath={repo.path}
              {status}
              onPush={hasRemote ? pushNow : undefined}
              loadPreview={(f, staged) => unwrap(api.diff({ kind: 'working', path: f.path, staged, untracked: f.code === '?' }))}
              selected={file?.key ?? null}
              onSelect={selectWorking}
              onStage={(p) => run(tr('Stage…'), () => unwrap(api.stage(p)))}
              onUnstage={(p) => run(tr('Unstage…'), () => unwrap(api.unstage(p)))}
              onDiscard={discard}
              {conflict}
              onOpenConflict={openConflict}
              onResolve={resolve}
              onFileMenu={workingFileMenu}
              onSplit={aiSplit}
              {splitting}
              onCommitBucket={(paths, msg, newBranch) =>
                run(
                  tr('Commit…'),
                  () => unwrap(api.commitPaths(paths, msg, newBranch)),
                  newBranch ? tr('Bucket auf Branch „{branch}“ committet', { branch: newBranch }) : tr('Bucket committet')
                )}
            />
            <CommitBox
              branch={status.branch}
              repoPath={repo?.path}
              stagedCount={status.staged.length}
              busy={!!busy}
              getLastMessage={() => unwrap(api.lastMessage())}
              onCommit={(msg, amend, sign) =>
                run(tr('Commit…'), () => unwrap(api.commit(msg, amend, sign)), amend ? tr('Commit geändert') : tr('Commit erstellt'))}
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
                onFileMenu={(f, e) =>
                  fileMenu(f.path, e, [{ label: tr('Änderung anzeigen'), action: () => selectRangeFile(f) }, { sep: true }])}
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
                    { label: tr('Änderung anzeigen'), action: () => selectCommitFile(f) },
                    { label: 'Diese Version wiederherstellen…', action: () => restoreFileFrom(d.hash, f.path) },
                    { sep: true }
                  ])}
                checks={selChecks}
                onChecks={openUrl}
              />
            {:else}
              <div class="empty empty-state">
                <div class="es-title">{tr('Commit im Verlauf auswählen')}</div>
                <div class="dim">{tr('Mit ↑ / ↓ blättern, ⌘/Strg-Klick wählt mehrere Commits aus.')}</div>
              </div>
            {/if}
          {/if}
        </section>
      {/if}
    </div>

    <StatusBar
      {status}
      path={repo.path}
      folderApp={FOLDER_APP}
      {autoFetch}
      fetchEvery={every(prefs.fetchMinutes)}
      onToggleAutoFetch={toggleAutoFetch}
      onShowFolder={() => showFolder()}
      onGear={gearMenu}
    />
  {/if}

  {#if prompt}
    <PromptModal spec={prompt} onClose={() => (prompt = null)} />
  {/if}
  <DragHint />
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
    <SplitModal
      commits={split.commits}
      items={split.items}
      truncated={split.truncated}
      onSubmit={applySplit}
      onClose={() => (split = null)}
    />
  {/if}
  {#if settings}
    <SettingsModal section={settings} {toast} onGithubChanged={loadGithub} onClose={() => (settings = null)} />
  {/if}
  {#if reflogOpen}
    <ReflogModal {...reflogActions} onClose={() => (reflogOpen = false)} />
  {/if}
  {#if worktreesOpen}
    <WorktreesModal
      load={() => unwrap(api.worktreeStatus())}
      onOpenTab={(path) => {
        worktreesOpen = false
        openRepo(() => unwrap(api.open(path)))
      }}
      onOpenIn={(path, where) => run(tr('Öffne…'), () => unwrap(api.openWorktreeIn(path, where)))}
      onRemove={removeWorktreeFromOverview}
      onAdd={() => {
        worktreesOpen = false
        addWorktree()
      }}
      onClose={() => (worktreesOpen = false)}
    />
  {/if}
  {#if snapshotsOpen}
    <SnapshotsModal
      load={() => unwrap(api.snapshots())}
      onCreate={async (label) => {
        try {
          const s = await unwrap(api.createSnapshot(label))
          toast(tr('Snapshot erstellt'), true)
          return s
        } catch (e) {
          showError(e, () => {}, tr('Snapshot'))
          return null
        }
      }}
      onRestore={async (entry) => {
        const ok = await api.confirm(
          tr('Snapshot „{action}“ wiederherstellen?', { action: entry.action }),
          tr('Aktueller Zustand wird zuvor automatisch als eigener Snapshot gesichert.'),
          tr('Wiederherstellen')
        )
        if (ok) await run(tr('Wiederherstellen…'), () => unwrap(api.restoreSnapshot(entry.id)), tr('Snapshot wiederhergestellt'))
      }}
      onClose={() => (snapshotsOpen = false)}
    />
  {/if}
  {#if stacksOpen}
    <StackModal
      load={() => unwrap(api.branchStacks())}
      pulls={gh?.pulls ?? []}
      onCheckout={(branch) =>
        run(tr('Checkout…'), () => unwrap(api.checkout(branch, false)), tr('Auf {name} gewechselt', { name: branch }))}
      onRestack={async (branches) => {
        await run(tr('Restack…'), async () => {
          const res = await unwrap(api.restackStack(branches))
          if (res.stoppedAt) {
            toast(tr('Konflikt beim Restack von „{branch}“ – bitte in „Änderungen“ lösen', { branch: res.stoppedAt }))
          } else if (res.restacked.length === 0) {
            toast(tr('Stack ist bereits aktuell'), true)
          } else {
            toast(tr('{n} Branches neu gestapelt', { n: res.restacked.length }), true)
          }
        })
      }}
      onPushStack={async (branches) => {
        await run(tr('Stack pushen…'), () => unwrap(api.pushStack(branches)), tr('Stack gepusht'))
      }}
      onCreateOnStack={(parent) =>
        (prompt = {
          title: tr('Neuer Branch auf {name}', { name: parent }),
          placeholder: tr('z. B. feat/teil-2'),
          okLabel: tr('Erstellen'),
          checkbox: tr('Direkt auschecken'),
          onSubmit: (name, co) =>
            run(tr('Branch…'), () => unwrap(api.createBranch(name, co, parent)), tr('Branch {name} erstellt', { name }))
        })}
      onSyncPrBase={async (num, base) => {
        await run(
          tr('PR aktualisieren…'),
          async () => (await unwrap(api.updatePullBase(num, base)), loadGithub()),
          tr('PR-Base auf {base} gesetzt', { base })
        )
      }}
      onClose={() => (stacksOpen = false)}
    />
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
  {#if shipOpen && repo}
    <ShipPanel
      {ship}
      intent={shipIntent}
      branch={current}
      onStart={startShip}
      onResume={resumeShip}
      onResumeInTerminal={resumeShipInTerminal}
      onShowLast={() => (shipIntent = null)}
      onStop={stopShip}
      onOpenUrl={openUrl}
      onCopy={(t) => copy(t, tr('Verlauf'))}
      onClose={() => (shipOpen = false)}
    />
  {/if}
  {#if localChecks.open && repo}
    <LocalChecksPanel
      info={localChecks.info}
      run={localChecks.run}
      onStart={startChecks}
      onStop={stopChecks}
      onSave={saveChecks}
      onCopy={(t) => copy(t, tr('Log'))}
      onClose={() => (localChecks.open = false)}
    />
  {/if}
  {#if textOut}
    <TextModal
      title={textOut.title}
      text={textOut.text}
      hint={textOut.hint}
      action={textOut.action}
      onCopy={(t) => copy(t, tr('Text'))}
      onClose={() => (textOut = null)}
    />
  {/if}
  {#if shortcuts}
    <ShortcutsModal {isMac} onClose={() => (shortcuts = false)} />
  {/if}
  <LogPanel />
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
  <Toasts />
</div>
