import { memo, useState } from 'react'

interface Line { kind: 'ctx' | 'add' | 'del' | 'h' | 'meta'; text: string; a?: number; b?: number }

function parse(diff: string): Line[] {
  const out: Line[] = []
  let a = 0
  let b = 0
  let inHunk = false
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git') || raw.startsWith('diff --cc')) { inHunk = false; continue }
    if (!inHunk) {
      if (raw.startsWith('@@')) {
        const m = /@@+ -(\d+)(?:,\d+)? (?:-\d+(?:,\d+)? )*\+(\d+)/.exec(raw)
        a = m ? Number(m[1]) : 0
        b = m ? Number(m[2]) : 0
        out.push({ kind: 'h', text: raw })
        inHunk = true
      } else if (raw.startsWith('Binary files')) {
        out.push({ kind: 'meta', text: 'Binärdatei – keine Textansicht' })
      } else if (/^(similarity|rename from|rename to|new file|deleted file|old mode|new mode)/.test(raw)) {
        out.push({ kind: 'meta', text: raw })
      }
      continue
    }
    if (raw.startsWith('@@')) {
      const m = /@@+ -(\d+)(?:,\d+)? (?:-\d+(?:,\d+)? )*\+(\d+)/.exec(raw)
      a = m ? Number(m[1]) : a
      b = m ? Number(m[2]) : b
      out.push({ kind: 'h', text: raw })
    } else if (raw.startsWith('+')) out.push({ kind: 'add', text: raw, b: b++ })
    else if (raw.startsWith('-')) out.push({ kind: 'del', text: raw, a: a++ })
    else if (raw.startsWith('\\')) out.push({ kind: 'meta', text: raw.slice(2) })
    else out.push({ kind: 'ctx', text: raw, a: a++, b: b++ })
  }
  // drop trailing empty context produced by the final newline
  while (out.length && out[out.length - 1].kind === 'ctx' && out[out.length - 1].text === '') out.pop()
  return out
}

const MAX_LINES = 5000
const SIZE_KEY = 'gitwerk.diffFontSize'
const MIN_SIZE = 10
const MAX_SIZE = 24

function loadSize(): number {
  const n = Number(localStorage.getItem(SIZE_KEY))
  return n >= MIN_SIZE && n <= MAX_SIZE ? n : 13
}

interface Props {
  title: string
  subtitle?: string
  diff: string | null
  loading: boolean
  onClose?: () => void
}

export const DiffView = memo(function DiffView({ title, subtitle, diff, loading, onClose }: Props) {
  const [size, setSize] = useState(loadSize)
  const changeSize = (delta: number) => {
    const next = Math.min(MAX_SIZE, Math.max(MIN_SIZE, size + delta))
    setSize(next)
    localStorage.setItem(SIZE_KEY, String(next))
  }
  const lines = diff ? parse(diff) : []
  const shown = lines.slice(0, MAX_LINES)
  return (
    <div className="diff mono" style={{ ['--diff-size' as string]: `${size}px` }}>
      <div className="dh">
        <span className="dh-title">{title}</span>
        {subtitle && <span className="dh-sub">{subtitle}</span>}
        {loading && <span className="spin" />}
        <span className="spacer" />
        <span className="sizer" title="Schriftgröße im Diff">
          <button className="btn small" onClick={() => changeSize(-1)} disabled={size <= MIN_SIZE}>A−</button>
          <span className="dim">{size}</span>
          <button className="btn small" onClick={() => changeSize(1)} disabled={size >= MAX_SIZE}>A+</button>
        </span>
        {onClose && (
          <button className="btn small" onClick={onClose} title="Zurück zum Verlauf (Esc)">✕ Schließen</button>
        )}
      </div>
      {diff !== null && lines.length === 0 && <div className="empty">Keine Textänderungen</div>}
      {shown.map((l, i) => (
        <div key={i} className={`dl ${l.kind === 'ctx' ? '' : l.kind}`}>
          <span className="ln">{l.a ?? ''}</span>
          <span className="ln">{l.b ?? ''}</span>
          <span className="tx">{l.text}</span>
        </div>
      ))}
      {lines.length > MAX_LINES && <div className="empty">… {lines.length - MAX_LINES} weitere Zeilen ausgeblendet</div>}
    </div>
  )
})
