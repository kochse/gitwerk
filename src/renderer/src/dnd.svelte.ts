/** Branch drag & drop between the sidebar and the graph (same window only). */
export interface DragBranch {
  name: string
  remote: boolean
}

/** Live drag state, read by the sidebar, the graph and the cursor hint. */
export const drag = $state<{ branch: DragBranch | null; over: string | null; x: number; y: number }>({
  branch: null,
  over: null,
  x: 0,
  y: 0,
})

export function startDrag(e: DragEvent, b: DragBranch) {
  drag.branch = b
  drag.over = null
  if (!e.dataTransfer) return
  e.dataTransfer.setData('text/plain', b.name)
  e.dataTransfer.effectAllowed = 'move'
  // A compact pill instead of a screenshot of the whole row
  const ghost = document.createElement('div')
  ghost.className = 'drag-ghost'
  ghost.textContent = `⑂ ${b.name}`
  document.body.append(ghost)
  e.dataTransfer.setDragImage(ghost, 12, 12)
  setTimeout(() => ghost.remove())
}

export function endDrag() {
  drag.branch = null
  drag.over = null
}

/** Whether local branch `target` accepts the branch being dragged. */
export function canDrop(target: string): boolean {
  return !!drag.branch && drag.branch.name !== target
}

export function dragOver(e: DragEvent, target: string) {
  if (!canDrop(target)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  drag.over = target
}

export function dragLeave(target: string) {
  if (drag.over === target) drag.over = null
}

/** Finishes a drop on `target`; returns the dragged branch if the drop is valid. */
export function takeDrop(e: DragEvent, target: string): DragBranch | null {
  const src = canDrop(target) ? drag.branch : null
  endDrag()
  if (src) e.preventDefault()
  return src
}
