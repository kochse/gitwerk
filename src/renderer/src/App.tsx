import { useCallback, useEffect, useRef, useState } from 'react'
import type { BranchInfo, Commit, CommitDetails, DiffSource, FileChange, RefsInfo, RepoInfo, StatusInfo } from '../../shared/types'
import { History } from './components/History'
import { Sidebar } from './components/Sidebar'
import { DiffView } from './components/DiffView'
import { ChangesList, CommitBox, CommitMeta, type FileKey } from './components/Panels'
import { PromptModal, type PromptSpec } from './components/Modal'
import { unwrap } from './util'
import { api as gitApi } from './api'

const api = gitApi
const LOG_LIMIT = 5000
const EMPTY_REFS: RefsInfo = { branches: [], tags: [], remotes: [], stashes: [] }

interface Toast { id: number; text: string; ok?: boolean }

export default function App() {
  const [repo, setRepo] = useState<RepoInfo | null>(null)
  const [recent, setRecent] = useState<string[]>([])
  const [status, setStatus] = useState<StatusInfo | null>(null)
  const [commits, setCommits] = useState<Commit[]>([])
  const [refs, setRefs] = useState<RefsInfo>(EMPTY_REFS)
  const [allBranches, setAllBranches] = useState(true)
  const [filter, setFilter] = useState('')
  const [tab, setTab] = useState<'changes' | 'commit'>('changes')
  const [selCommit, setSelCommit] = useState<string | null>(null)
  const [scrollTo, setScrollTo] = useState<string | null>(null)
  const [details, setDetails] = useState<CommitDetails | null>(null)
  const [file, setFile] = useState<{ key: FileKey; src: DiffSource } | null>(null)
  const [diff, setDiff] = useState<string | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [prompt, setPrompt] = useState<PromptSpec | null>(null)
  const [tick, setTick] = useState(0) // bumps when the working tree changed
  const toastId = useRef(0)

  const toast = useCallback((text: string, ok = false) => {
    const id = ++toastId.current
    setToasts((t) => [...t, { id, text, ok }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ok ? 2500 : 7000)
  }, [])

  const refresh = useCallback(async () => {
    try {
      const [s, l, r] = await Promise.all([
        unwrap(api.status()),
        unwrap(api.log({ all: allBranches, limit: LOG_LIMIT })),
        unwrap(api.refs())
      ])
      setStatus(s)
      setCommits(l)
      setRefs(r)
      setTick((t) => t + 1)
    } catch (e) {
      toast((e as Error).message)
    }
  }, [allBranches, toast])

  /** Runs a git action with a busy indicator, error toast and refresh. */
  const run = useCallback(
    async (label: string, fn: () => Promise<unknown>, success?: string): Promise<boolean> => {
      setBusy(label)
      try {
        await fn()
        if (success) toast(success, true)
        return true
      } catch (e) {
        toast((e as Error).message)
        return false
      } finally {
        setBusy(null)
        refresh()
      }
    },
    [refresh, toast]
  )

  // a repository may already be open (command line argument)
  useEffect(() => {
    unwrap(api.current()).then((r) => r && setRepo(r)).catch(() => {})
  }, [])

  // initial: recent list
  useEffect(() => {
    unwrap(api.recent()).then(setRecent).catch(() => {})
  }, [repo])

  // load repo data + watch for changes
  useEffect(() => {
    if (!repo) return
    refresh()
    return api.onChanged(refresh)
  }, [repo, refresh])

  // commit details
  useEffect(() => {
    if (!selCommit) return setDetails(null)
    let live = true
    unwrap(api.commitDetails(selCommit))
      .then((d) => live && setDetails(d))
      .catch((e) => toast(e.message))
    return () => { live = false }
  }, [selCommit, toast])

  // diff of selected file (reloads for working files when the tree changes)
  const diffDeps = file?.src.kind === 'working' ? tick : 0
  useEffect(() => {
    if (!file) return setDiff(null)
    let live = true
    setDiffLoading(true)
    unwrap(api.diff(file.src))
      .then((d) => live && setDiff(d))
      .catch((e) => live && setDiff(`\\ ${e.message}`))
      .finally(() => live && setDiffLoading(false))
    return () => { live = false }
  }, [file, diffDeps])

  // drop selection of working files that disappeared
  useEffect(() => {
    if (!status || file?.key.kind !== 'working') return
    const k = file.key
    const list = k.staged ? status.staged : status.unstaged
    if (!list.some((f) => f.path === k.path)) setFile(null)
  }, [status]) // eslint-disable-line react-hooks/exhaustive-deps

  const openRepo = async (fn: () => Promise<RepoInfo | null>) => {
    try {
      setBusy('Öffne…')
      const r = await fn()
      if (!r) return
      setRepo(r)
      setSelCommit(null)
      setFile(null)
      setFilter('')
      setTab('changes')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const selectWorking = (f: FileChange, staged: boolean) => {
    setFile({ key: { kind: 'working', staged, path: f.path }, src: { kind: 'working', path: f.path, staged, untracked: f.code === '?' } })
  }
  const selectCommitFile = (f: FileChange) => {
    if (!details) return
    setFile({ key: { kind: 'commit', hash: details.hash, path: f.path }, src: { kind: 'commit', hash: details.hash, path: f.path } })
  }

  const onSelectCommit = (hash: string) => {
    setSelCommit(hash)
    setTab('commit')
    setFile(null)
  }

  const jump = (name: string) => {
    const c = commits.find((c) => c.refs.some((r) => r === name || r === `HEAD -> ${name}` || r === `tag: ${name}`))
    if (c) {
      onSelectCommit(c.hash)
      setScrollTo(c.hash + ':' + Date.now())
    }
  }

  const checkout = (b: BranchInfo) => run('Checkout…', () => unwrap(api.checkout(b.name, b.remote)), `Ausgecheckt: ${b.remote ? b.name.split('/').slice(1).join('/') : b.name}`)

  const newBranch = () =>
    setPrompt({
      title: 'Neuer Branch',
      placeholder: 'z. B. feature/neues-feature',
      okLabel: 'Erstellen',
      checkbox: 'Direkt auschecken',
      onSubmit: (name, co) => run('Branch…', () => unwrap(api.createBranch(name, co)), `Branch ${name} erstellt`)
    })

  const stash = () =>
    setPrompt({
      title: 'Änderungen stashen',
      placeholder: 'Nachricht (optional)',
      okLabel: 'Stash',
      onSubmit: (msg) => run('Stash…', () => unwrap(api.stash(msg)), 'Änderungen gestasht')
    })

  const discard = async (f: FileChange) => {
    const ok = await api.confirm(`Änderungen an „${f.path}“ verwerfen?`, f.code === '?' ? 'Die neue Datei wird gelöscht.' : 'Die Änderungen gehen verloren.', 'Verwerfen')
    if (ok) run('Verwerfe…', () => unwrap(api.discard(f)))
  }

  const deleteBranch = async (b: BranchInfo) => {
    const ok = await api.confirm(`Branch „${b.name}“ löschen?`, 'Nur möglich, wenn er vollständig gemergt ist.', 'Löschen')
    if (ok) run('Lösche…', () => unwrap(api.deleteBranch(b.name)), `Branch ${b.name} gelöscht`)
  }

  const merge = async (b: BranchInfo) => {
    const ok = await api.confirm(`„${b.name}“ in „${status?.branch}“ mergen?`, '', 'Mergen')
    if (ok) run('Merge…', () => unwrap(api.merge(b.name)), `${b.name} gemergt`)
  }

  const dropStash = async (i: number) => {
    const ok = await api.confirm(`Stash ${i} verwerfen?`, 'Das kann nicht rückgängig gemacht werden.', 'Verwerfen')
    if (ok) run('Stash…', () => unwrap(api.stashDrop(i)))
  }

  // Esc closes the diff and returns to the history
  useEffect(() => {
    if (!file) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !prompt) setFile(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [file, prompt])

  const diffSubtitle = !file
    ? ''
    : file.key.kind === 'working'
      ? file.key.staged ? 'Staged' : 'Arbeitsverzeichnis'
      : `Commit ${file.key.hash.slice(0, 7)}`

  const isMac = api.platform === 'darwin'
  const changeCount = status ? status.staged.length + status.unstaged.length + status.conflicted.length : 0

  if (!repo) {
    return (
      <div className="app">
        <div className={`titlebar electrobun-webkit-app-region-drag ${isMac ? 'mac' : ''}`}><div className="spacer" /></div>
        <div className="welcome">
          <div className="card">
            <h1>Git<span>werk</span></h1>
            <p className="dim">Öffne ein lokales Repository oder klone eines.</p>
            <div className="row">
              <button className="btn primary" onClick={() => openRepo(() => unwrap(api.openDialog()))}>Repository öffnen…</button>
              <button
                className="btn"
                onClick={() =>
                  setPrompt({
                    title: 'Repository klonen',
                    placeholder: 'https://github.com/user/repo.git',
                    okLabel: 'Zielordner wählen…',
                    onSubmit: (url) => openRepo(() => unwrap(api.clone(url)))
                  })
                }
              >
                Klonen…
              </button>
              {busy && <span className="spin" />}
            </div>
            {recent.length > 0 && (
              <div className="recent">
                <div className="sec" style={{ padding: '8px 10px 4px' }}>Zuletzt geöffnet</div>
                {recent.map((p) => (
                  <button key={p} onClick={() => openRepo(() => unwrap(api.open(p)))}>
                    {p.split(/[\\/]/).pop()}
                    <small>{p}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {prompt && <PromptModal spec={prompt} onClose={() => setPrompt(null)} />}
        <Toasts toasts={toasts} />
      </div>
    )
  }

  const hasRemote = refs.remotes.length > 0
  return (
    <div className="app">
      <div className={`titlebar electrobun-webkit-app-region-drag ${isMac ? 'mac' : ''}`}>
        <button className="repo-name" title="Anderes Repository öffnen" onClick={async () => { await api.close(); setRepo(null); setStatus(null); setCommits([]); setRefs(EMPTY_REFS) }}>
          📁 {repo.name} <span className="dim">▾</span>
        </button>
        <div className="chip" title={status?.tracking ? `verfolgt ${status.tracking}` : 'kein Upstream'}>
          <span className="dot" style={status?.detached ? { background: 'var(--yellow)' } : undefined} />
          ⎇ {status?.detached ? 'detached HEAD' : status?.branch ?? '…'}
        </div>
        {busy && <span className="spin" title={busy} />}
        <div className="spacer" />
        <button className="btn" disabled={!!busy || !hasRemote} onClick={() => run('Fetch…', () => unwrap(api.fetch()), 'Fetch abgeschlossen')}>↓ Fetch</button>
        <button className="btn" disabled={!!busy || !status?.tracking} onClick={() => run('Pull…', () => unwrap(api.pull()), 'Pull abgeschlossen')}>
          ⇣ Pull {!!status?.behind && <b>{status.behind}</b>}
        </button>
        <button className="btn" disabled={!!busy || !hasRemote} onClick={() => run('Push…', () => unwrap(api.push()), 'Push abgeschlossen')}>
          ⇡ Push {!!status?.ahead && <b>{status.ahead}</b>}
        </button>
        <button className="btn" disabled={!!busy} onClick={newBranch}>⑂ Branch</button>
        <button className="btn" disabled={!!busy || changeCount === 0} onClick={stash}>⊟ Stash</button>
      </div>

      <div className="main">
        <Sidebar
          refs={refs}
          changeCount={changeCount}
          tab={tab}
          onTab={setTab}
          onCheckout={checkout}
          onNewBranch={newBranch}
          onMerge={merge}
          onDeleteBranch={deleteBranch}
          onJump={jump}
          onStashApply={(i, pop) => run('Stash…', () => unwrap(api.stashApply(i, pop)), pop ? 'Stash angewendet und entfernt' : 'Stash angewendet')}
          onStashDrop={dropStash}
        />

        <section className="hist">
          <div className="toolbar">
            <input className="search" placeholder="⌕ Commits, Autoren, Refs oder SHA suchen…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <select className="btn" value={allBranches ? 'all' : 'head'} onChange={(e) => setAllBranches(e.target.value === 'all')}>
              <option value="all">Alle Branches</option>
              <option value="head">Nur aktueller Branch</option>
            </select>
          </div>
          <History commits={commits} filter={filter} selected={selCommit} scrollTo={scrollTo?.split(':')[0] ?? null} onSelect={onSelectCommit} />
          {file && (
            <div className="diff-overlay">
              <DiffView title={file.key.path} subtitle={diffSubtitle} diff={diff} loading={diffLoading} onClose={() => setFile(null)} />
            </div>
          )}
        </section>

        <section className="detail">
          <div className="tabs">
            <button className={tab === 'changes' ? 'on' : ''} onClick={() => { setTab('changes'); setFile(null) }}>
              Änderungen{changeCount > 0 && <span className="badge">{changeCount}</span>}
            </button>
            <button className={tab === 'commit' ? 'on' : ''} onClick={() => { setTab('commit'); setFile(null) }}>Commit-Details</button>
          </div>
          {tab === 'changes' && status && (
            <>
              <ChangesList
                status={status}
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
            </>
          )}
          {tab === 'commit' &&
            (details ? (
              <>
                <CommitMeta d={details} selected={file?.key ?? null} onSelect={selectCommitFile} />
              </>
            ) : (
              <div className="empty">Commit im Verlauf auswählen</div>
            ))}
        </section>
      </div>

      <div className="status">
        <span>⎇ {status?.branch ?? '—'}</span>
        {status?.tracking && <span>↑{status.ahead} ↓{status.behind} gegenüber {status.tracking}</span>}
        {status && <span>{status.staged.length} staged · {status.unstaged.length} geändert</span>}
        <div className="spacer" />
        <span>{commits.length >= LOG_LIMIT ? `${LOG_LIMIT}+ Commits` : `${commits.length} Commits`}</span>
        <span title={repo.path}>{repo.path}</span>
      </div>

      {prompt && <PromptModal spec={prompt} onClose={() => setPrompt(null)} />}
      <Toasts toasts={toasts} />
    </div>
  )
}

function Toasts({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.ok ? 'ok' : ''}`}>{t.text}</div>
      ))}
    </div>
  )
}
