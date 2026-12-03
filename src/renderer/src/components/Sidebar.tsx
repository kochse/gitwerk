import { useState } from 'react'
import type { BranchInfo, RefsInfo } from '../../../shared/types'

interface Props {
  refs: RefsInfo
  changeCount: number
  tab: 'changes' | 'commit'
  onTab: (t: 'changes' | 'commit') => void
  onCheckout: (b: BranchInfo) => void
  onNewBranch: () => void
  onMerge: (b: BranchInfo) => void
  onDeleteBranch: (b: BranchInfo) => void
  onJump: (commitish: string) => void
  onStashApply: (index: number, pop: boolean) => void
  onStashDrop: (index: number) => void
}

export function Sidebar(p: Props) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const local = p.refs.branches.filter((b) => !b.remote)
  const remote = p.refs.branches.filter((b) => b.remote)

  return (
    <aside className="side">
      <div className="sec">Workspace</div>
      <div className={`item ${p.tab === 'changes' ? 'active' : ''}`} onClick={() => p.onTab('changes')}>
        <span className="ico">◉</span>Änderungen<span className="n">{p.changeCount || ''}</span>
      </div>
      <div className={`item ${p.tab === 'commit' ? 'active' : ''}`} onClick={() => p.onTab('commit')}>
        <span className="ico">≡</span>Commit-Details
      </div>

      <div className="sec">
        Branches <button title="Neuer Branch" onClick={p.onNewBranch}>＋</button>
      </div>
      {local.map((b) => (
        <div
          key={b.name}
          className={`item ${b.current ? 'current' : ''}`}
          title={b.current ? 'Aktueller Branch' : 'Doppelklick zum Auschecken'}
          onClick={() => p.onJump(b.name)}
          onDoubleClick={() => !b.current && p.onCheckout(b)}
        >
          <span className="ico">{b.current ? '●' : '○'}</span>
          <span className="label">{b.name}</span>
          {!b.current && (
            <span className="acts">
              <button className="iconbtn" title="Auschecken" onClick={(e) => (e.stopPropagation(), p.onCheckout(b))}>⎇</button>
              <button className="iconbtn" title="In aktuellen Branch mergen" onClick={(e) => (e.stopPropagation(), p.onMerge(b))}>⤵</button>
              <button className="iconbtn" title="Löschen" onClick={(e) => (e.stopPropagation(), p.onDeleteBranch(b))}>✕</button>
            </span>
          )}
        </div>
      ))}

      {p.refs.remotes.length > 0 && <div className="sec">Remotes</div>}
      {p.refs.remotes.map((r) => {
        const list = remote.filter((b) => b.name.startsWith(r + '/'))
        const isOpen = open[r] ?? false
        return (
          <div key={r}>
            <div className="item" onClick={() => setOpen({ ...open, [r]: !isOpen })}>
              <span className="ico">{isOpen ? '▾' : '▸'}</span>
              <span className="label">{r}</span>
              <span className="n">{list.length}</span>
            </div>
            {isOpen &&
              list.map((b) => (
                <div
                  key={b.name}
                  className="item sub"
                  title="Doppelklick: lokalen Branch auschecken"
                  onClick={() => p.onJump(b.name)}
                  onDoubleClick={() => p.onCheckout(b)}
                >
                  <span className="ico">☁</span>
                  <span className="label">{b.name.slice(r.length + 1)}</span>
                </div>
              ))}
          </div>
        )
      })}

      {p.refs.tags.length > 0 && <div className="sec">Tags</div>}
      {p.refs.tags.slice(0, 50).map((t) => (
        <div key={t} className="item" onClick={() => p.onJump(t)}>
          <span className="ico">⌂</span>
          <span className="label">{t}</span>
        </div>
      ))}

      {p.refs.stashes.length > 0 && <div className="sec">Stashes</div>}
      {p.refs.stashes.map((s) => (
        <div key={s.hash} className="item" title={s.message}>
          <span className="ico">⊟</span>
          <span className="label">{s.message.replace(/^(WIP )?[Oo]n [^:]+: /, '')}</span>
          <span className="acts">
            <button className="iconbtn" title="Anwenden und entfernen (pop)" onClick={() => p.onStashApply(s.index, true)}>↥</button>
            <button className="iconbtn" title="Anwenden (behalten)" onClick={() => p.onStashApply(s.index, false)}>⧉</button>
            <button className="iconbtn" title="Verwerfen" onClick={() => p.onStashDrop(s.index)}>✕</button>
          </span>
        </div>
      ))}
    </aside>
  )
}
