import { useEffect, useRef, useState } from 'react'

export interface PromptSpec {
  title: string
  placeholder: string
  okLabel: string
  initial?: string
  checkbox?: string
  onSubmit: (value: string, checked: boolean) => void
}

export function PromptModal({ spec, onClose }: { spec: PromptSpec; onClose: () => void }) {
  const [value, setValue] = useState(spec.initial ?? '')
  const [checked, setChecked] = useState(true)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const submit = () => {
    if (!value.trim() && !spec.checkbox) return
    spec.onSubmit(value.trim(), checked)
    onClose()
  }
  return (
    <div className="backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>{spec.title}</h2>
        <input
          ref={ref}
          className="input"
          placeholder={spec.placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') onClose()
          }}
        />
        {spec.checkbox && (
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            {spec.checkbox}
          </label>
        )}
        <div className="row">
          <div className="spacer" />
          <button className="btn" onClick={onClose}>Abbrechen</button>
          <button className="btn primary" onClick={submit}>{spec.okLabel}</button>
        </div>
      </div>
    </div>
  )
}
