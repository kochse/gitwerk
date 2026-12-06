/** A file in a unified diff, split into its header and hunks. */
export interface FilePatch {
  path: string
  /** lines before the first hunk (diff --git, index, ---, +++) */
  header: string[]
  /** each hunk with its @@ line */
  hunks: string[][]
  /** added, deleted, binary or mode-only: staged as a whole file */
  whole: boolean
  /** short description for whole-file items */
  kind: 'neu' | 'gelöscht' | 'binär' | 'geändert'
}

/** Splits `git diff` output (without renames) into files and hunks. */
export function parsePatch(diff: string): FilePatch[] {
  const files: FilePatch[] = []
  let cur: FilePatch | null = null
  let hunk: string[] | null = null
  const lines = diff.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  for (const l of lines) {
    if (l.startsWith('diff --git ')) {
      const m = / b\/(.*)$/.exec(l)
      cur = { path: m ? m[1] : l, header: [l], hunks: [], whole: false, kind: 'geändert' }
      hunk = null
      files.push(cur)
      continue
    }
    if (!cur) continue
    if (l.startsWith('@@')) {
      hunk = [l]
      cur.hunks.push(hunk)
      continue
    }
    if (hunk) {
      hunk.push(l)
      continue
    }
    cur.header.push(l)
    if (l.startsWith('new file mode')) {
      cur.whole = true
      cur.kind = 'neu'
    } else if (l.startsWith('deleted file mode')) {
      cur.whole = true
      cur.kind = 'gelöscht'
    } else if (l.startsWith('Binary files') || l === 'GIT binary patch') {
      cur.whole = true
      cur.kind = 'binär'
    }
  }
  for (const f of files) if (f.hunks.length === 0) f.whole = true
  return files
}

/** Item ids: "F<n>" for a whole file, "F<n>H<m>" for one hunk (both 1-based). */
export interface ItemRef {
  id: string
  file: number
  hunk: number | null
}

export function itemIds(files: FilePatch[]): ItemRef[] {
  return files.flatMap((f, i): ItemRef[] =>
    f.whole ? [{ id: `F${i + 1}`, file: i, hunk: null }] : f.hunks.map((_, h) => ({ id: `F${i + 1}H${h + 1}`, file: i, hunk: h }))
  )
}

/**
 * Builds a patch with the given hunks only (file index → hunk indices).
 * Line counts may be off once earlier hunks are left out; apply it with `git apply --recount`.
 */
export function buildHunkPatch(files: FilePatch[], pick: Map<number, Set<number>>): string {
  const out: string[] = []
  for (const [fi, hunks] of [...pick.entries()].sort((a, b) => a[0] - b[0])) {
    const f = files[fi]
    if (!f || f.whole || hunks.size === 0) continue
    out.push(...f.header)
    for (const h of [...hunks].sort((a, b) => a - b)) out.push(...f.hunks[h])
  }
  return out.length ? out.join('\n') + '\n' : ''
}
