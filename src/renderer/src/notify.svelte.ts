/** Toasts and the session's message log (🔔 panel in the status bar). */

export interface Toast {
  id: number
  text: string
  ok?: boolean
  /** ways out, e.g. "Änderungen stashen" */
  actions?: { label: string; run: () => void }[]
  /** git's own output */
  detail?: string
}

export type LogEntry = Toast & { time: number }

export const notify = $state({
  toasts: [] as Toast[],
  /** every message of this session, newest first */
  log: [] as LogEntry[],
  unread: 0,
  logOpen: false,
})

let toastId = 0

export function toast(text: string, ok = false, extra: Pick<Toast, 'actions' | 'detail'> = {}) {
  const id = ++toastId
  notify.toasts.push({ id, text, ok, ...extra })
  notify.log = [{ id, text, ok, detail: extra.detail, time: Date.now() }, ...notify.log].slice(0, 100)
  if (!notify.logOpen) notify.unread++
  setTimeout(() => closeToast(id), extra.actions?.length ? 15000 : ok ? 2500 : 8000)
}

export function closeToast(id: number) {
  notify.toasts = notify.toasts.filter((t) => t.id !== id)
}

/** Opens (or toggles) the message panel and marks everything read. */
export function showLog(open = !notify.logOpen) {
  notify.logOpen = open
  notify.unread = 0
}
