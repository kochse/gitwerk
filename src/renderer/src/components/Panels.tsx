import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { CommitDetails, FileChange, StatusInfo } from '../../../shared/types'
import { splitPath } from '../util'

function FileRow({ f, on, onClick, children }: { f: FileChange; on: boolean; onClick: () => void; children?: ReactNode }) {
  const { dir, base } = splitPath(f.path)
  return (
    <div className={`f ${on ? 'on' : ''}`} onClick={onClick} title={f.from ? `${f.from} → ${f.path}` : f.path}>
      <div className={`st ${f.code}`}>{f.code === '?' ? 'A' : f.code}</div>
      <span className="name">
        <span>{base}</span> <span className="dim">{dir}</span>
      </span>
      {children && <span className="acts">{children}</span>}
    </div>
  )
}

export type FileKey = { kind: 'working'; staged: boolean; path: string } | { kind: 'commit'; hash: string; path: string }

interface ChangesProps {
  status: StatusInfo
  selected: FileKey | null
  onSelect: (f: FileChange, staged: boolean) => void
  onStage: (paths: string[]) => void
  onUnstage: (paths: string[]) => void
  onDiscard: (f: FileChange) => void
}

export function ChangesList({ status, selected, onSelect, onStage, onUnstage, onDiscard }: ChangesProps) {
  const isSel = (f: FileChange, staged: boolean) =>
    selected?.kind === 'working' && selected.staged === staged && selected.path === f.path
  return (
    <div className="files">
      {status.conflicted.length > 0 && (
        <>
          <div className="sec">Konflikte ({status.conflicted.length})</div>
          {status.conflicted.map((p) => (
            <FileRow key={p} f={{ path: p, code: 'U' }} on={false} onClick={() => {}}>
              <button className="iconbtn" title="Als gelöst markieren (stagen)" onClick={(e) => (e.stopPropagation(), onStage([p]))}>✓</button>
            </FileRow>
          ))}
        </>
      )}
      <div className="sec">
        Staged ({status.staged.length})
        {status.staged.length > 0 && <button onClick={() => onUnstage(status.staged.map((f) => f.path))}>− alle</button>}
      </div>
      {status.staged.map((f) => (
        <FileRow key={'s' + f.path} f={f} on={isSel(f, true)} onClick={() => onSelect(f, true)}>
          <button className="iconbtn" title="Unstage" onClick={(e) => (e.stopPropagation(), onUnstage([f.path]))}>−</button>
        </FileRow>
      ))}
      <div className="sec">
        Unstaged ({status.unstaged.length})
        {status.unstaged.length > 0 && <button onClick={() => onStage(status.unstaged.map((f) => f.path))}>＋ alle</button>}
      </div>
      {status.unstaged.map((f) => (
        <FileRow key={'u' + f.path} f={f} on={isSel(f, false)} onClick={() => onSelect(f, false)}>
          <button className="iconbtn" title="Änderungen verwerfen" onClick={(e) => (e.stopPropagation(), onDiscard(f))}>↺</button>
          <button className="iconbtn" title="Stage" onClick={(e) => (e.stopPropagation(), onStage([f.path]))}>＋</button>
        </FileRow>
      ))}
      {status.staged.length + status.unstaged.length + status.conflicted.length === 0 && (
        <div className="empty" style={{ padding: 16 }}>Arbeitsverzeichnis ist sauber ✓</div>
      )}
    </div>
  )
}

interface CommitBoxProps {
  branch: string | null
  stagedCount: number
  busy: boolean
  getLastMessage: () => Promise<string>
  onCommit: (message: string, amend: boolean) => Promise<boolean>
}

export function CommitBox({ branch, stagedCount, busy, getLastMessage, onCommit }: CommitBoxProps) {
  const [summary, setSummary] = useState('')
  const [body, setBody] = useState('')
  const [amend, setAmend] = useState(false)

  useEffect(() => {
    if (!amend) return
    getLastMessage().then((m) => {
      const [first, ...rest] = m.split('\n')
      setSummary(first ?? '')
      setBody(rest.join('\n').trim())
    })
  }, [amend]) // eslint-disable-line react-hooks/exhaustive-deps

  const can = !busy && summary.trim() !== '' && (stagedCount > 0 || amend)
  const submit = async () => {
    if (!can) return
    const msg = body.trim() ? `${summary.trim()}\n\n${body.trim()}` : summary.trim()
    if (await onCommit(msg, amend)) {
      setSummary('')
      setBody('')
      setAmend(false)
    }
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
  }
  return (
    <div className="commitbox">
      <input className="input" placeholder="Zusammenfassung (erforderlich)" value={summary} onChange={(e) => setSummary(e.target.value)} onKeyDown={onKey} />
      <textarea className="input" placeholder="Beschreibung (optional)…" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={onKey} />
      <div className="row">
        <label className="check">
          <input type="checkbox" checked={amend} onChange={(e) => setAmend(e.target.checked)} /> Amend
        </label>
        <div className="spacer" />
        <button className="btn primary" disabled={!can} onClick={submit} title="⌘/Strg + Enter">
          {amend ? 'Commit ändern' : `Commit auf ${branch ?? 'HEAD'}`}
        </button>
      </div>
    </div>
  )
}

export function CommitMeta({ d, selected, onSelect }: { d: CommitDetails; selected: FileKey | null; onSelect: (f: FileChange) => void }) {
  return (
    <>
      <div className="meta-box">
        <h3>{d.subject}</h3>
        {d.body && <pre>{d.body}</pre>}
        <div className="kv">
          <span>Autor</span><span>{d.author} &lt;{d.email}&gt;</span>
          <span>Datum</span><span>{new Date(d.date).toLocaleString('de-DE')}</span>
          <span>Commit</span><span className="mono">{d.hash}</span>
          {d.parents.length > 0 && (<><span>Eltern</span><span className="mono">{d.parents.map((p) => p.slice(0, 7)).join(', ')}</span></>)}
        </div>
      </div>
      <div className="files">
        <div className="sec">Dateien ({d.files.length})</div>
        {d.files.map((f) => (
          <FileRow key={f.path} f={f} on={selected?.kind === 'commit' && selected.path === f.path} onClick={() => onSelect(f)} />
        ))}
      </div>
    </>
  )
}
