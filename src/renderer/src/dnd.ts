/** Branch drag & drop between the sidebar and the graph (same window only). */
export interface DragBranch {
  name: string
  remote: boolean
}

let current: DragBranch | null = null

export function startDrag(e: DragEvent, b: DragBranch) {
  current = b
  if (e.dataTransfer) {
    e.dataTransfer.setData('text/plain', b.name)
    e.dataTransfer.effectAllowed = 'move'
  }
}

export function endDrag() {
  current = null
}

/** The branch being dragged, if it may be dropped on local branch `target`. */
export function dropSource(target: string): DragBranch | null {
  return current && current.name !== target ? current : null
}
