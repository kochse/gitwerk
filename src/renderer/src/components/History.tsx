import { memo, useEffect, useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { Commit } from '../../../shared/types'
import { layoutGraph, LANE_COLORS, type GraphRow } from '../graph'
import { relTime } from '../util'

const ROW = 28
const LANE_W = 14
const PAD = 12

const lx = (lane: number) => PAD + lane * LANE_W
const ly = (y: 0 | 1 | 2) => (y === 0 ? 0 : y === 1 ? ROW / 2 : ROW)

function GraphCell({ row, width }: { row: GraphRow; width: number }) {
  return (
    <svg width={width} height={ROW}>
      {row.segments.map((s, i) => {
        const x1 = lx(s.x1)
        const x2 = lx(s.x2)
        const y1 = ly(s.y1)
        const y2 = ly(s.y2)
        const d = x1 === x2 ? `M${x1} ${y1}L${x2} ${y2}` : `M${x1} ${y1}C${x1} ${(y1 + y2) / 2 + 4},${x2} ${(y1 + y2) / 2 - 4},${x2} ${y2}`
        return <path key={i} d={d} stroke={LANE_COLORS[s.color]} strokeWidth={2} fill="none" />
      })}
      {row.merge ? (
        <circle cx={lx(row.lane)} cy={ROW / 2} r={4.5} fill="#0f1115" stroke={LANE_COLORS[row.color]} strokeWidth={2} />
      ) : (
        <circle cx={lx(row.lane)} cy={ROW / 2} r={4.5} fill={LANE_COLORS[row.color]} />
      )}
    </svg>
  )
}

function RefLabel({ r }: { r: string }) {
  if (r.startsWith('HEAD -> ')) return <span className="ref head">{r.slice(8)}</span>
  if (r === 'HEAD') return <span className="ref HEAD">HEAD</span>
  if (r.startsWith('tag: ')) return <span className="ref tag">{r.slice(5)}</span>
  if (r.includes('/')) return <span className="ref remote">{r}</span>
  return <span className="ref head">{r}</span>
}

interface Props {
  commits: Commit[]
  filter: string
  selected: string | null
  scrollTo: string | null
  onSelect: (hash: string) => void
}

export const History = memo(function History({ commits, filter, selected, scrollTo, onSelect }: Props) {
  const graph = useMemo(() => layoutGraph(commits), [commits])
  const q = filter.trim().toLowerCase()
  const rows = useMemo(() => {
    const all = commits.map((c, i) => ({ c, g: graph.rows[i] }))
    if (!q) return all
    return all.filter(({ c }) =>
      c.subject.toLowerCase().includes(q) || c.author.toLowerCase().includes(q) || c.hash.startsWith(q) || c.refs.some((r) => r.toLowerCase().includes(q))
    )
  }, [commits, graph, q])
  const showGraph = !q
  const gw = showGraph ? Math.max(56, Math.min(PAD * 2 + (graph.width - 1) * LANE_W, 220)) : 0

  const parent = useRef<HTMLDivElement>(null)
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current, estimateSize: () => ROW, overscan: 20 })

  useEffect(() => {
    if (!scrollTo) return
    const i = rows.findIndex((r) => r.c.hash === scrollTo)
    if (i >= 0) v.scrollToIndex(i, { align: 'center' })
  }, [scrollTo]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="thead" style={{ ['--gw' as string]: `${gw}px` }}>
        <div style={{ paddingLeft: 10 }}>{showGraph ? 'Graph' : ''}</div>
        <div>Nachricht</div>
        <div>Autor</div>
        <div>Datum</div>
        <div>SHA</div>
      </div>
      <div className="scroller" ref={parent}>
        {rows.length === 0 && <div className="empty">{q ? 'Keine Treffer' : 'Noch keine Commits'}</div>}
        <div style={{ height: v.getTotalSize(), position: 'relative' }}>
          {v.getVirtualItems().map((it) => {
            const { c, g } = rows[it.index]
            return (
              <div
                key={c.hash}
                className={`crow ${c.hash === selected ? 'sel' : ''}`}
                style={{ top: it.start, ['--gw' as string]: `${gw}px` }}
                onClick={() => onSelect(c.hash)}
              >
                <div>{showGraph && <GraphCell row={g} width={gw} />}</div>
                <div title={c.subject}>
                  {c.refs.map((r) => <RefLabel key={r} r={r} />)}
                  {c.subject}
                </div>
                <div className="dim" title={c.email}>{c.author}</div>
                <div className="dim" title={new Date(c.date).toLocaleString('de-DE')}>{relTime(c.date)}</div>
                <div className="mono dim">{c.hash.slice(0, 7)}</div>
              </div>
            )
          })}
        </div>
      </div>
    </>
  )
})
