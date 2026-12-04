/** Branch and commit drag & drop between the sidebar and the graph (same window only). */
export interface DragBranch {
  name: string
  remote: boolean
}

/** A commit from the history, dropped on a branch to cherry-pick it there */
export interface DragCommit {
  hash: string
  subject: string
}

export type DragSource = DragBranch | DragCommit
export const isCommit = (s: DragSource): s is DragCommit => 'hash' in s

/** Live drag state, read by the sidebar, the graph and the cursor hint. */
export const drag = $state<{ branch: DragBranch | null; commit: DragCommit | null; over: string | null; x: number; y: number }>({
  branch: null,
  commit: null,
  over: null,
  x: 0,
  y: 0,
})

function setGhost(e: DragEvent, data: string, label: string) {
  if (!e.dataTransfer) return
  e.dataTransfer.setData('text/plain', data)
  e.dataTransfer.effectAllowed = 'copyMove'
  // A compact pill instead of a screenshot of the whole row
  const ghost = document.createElement('div')
  ghost.className = 'drag-ghost'
  ghost.textContent = label
  document.body.append(ghost)
  e.dataTransfer.setDragImage(ghost, 12, 12)
  setTimeout(() => ghost.remove())
}

export function startDrag(e: DragEvent, b: DragBranch) {
  e.stopPropagation() // a branch label sits inside a draggable commit row
  drag.branch = b
  drag.commit = null
  drag.over = null
  setGhost(e, b.name, `⑂ ${b.name}`)
}

export function startCommitDrag(e: DragEvent, c: DragCommit) {
  drag.commit = c
  drag.branch = null
  drag.over = null
  setGhost(e, c.hash, `● ${c.hash.slice(0, 7)} ${c.subject.length > 40 ? c.subject.slice(0, 40) + '…' : c.subject}`)
}

export function endDrag() {
  drag.branch = null
  drag.commit = null
  drag.over = null
}

/** Whether local branch `target` accepts what is being dragged. */
export function canDrop(target: string): boolean {
  return !!drag.commit || (!!drag.branch && drag.branch.name !== target)
}

export function dragOver(e: DragEvent, target: string) {
  if (!canDrop(target)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = drag.commit ? 'copy' : 'move'
  drag.over = target
}

export function dragLeave(target: string) {
  if (drag.over === target) drag.over = null
}

/** Finishes a drop on `target`; returns the dragged branch or commit if the drop is valid. */
export function takeDrop(e: DragEvent, target: string): DragSource | null {
  const src = canDrop(target) ? (drag.commit ?? drag.branch) : null
  endDrag()
  if (src) e.preventDefault()
  return src
}
