import type { BranchTips, NewCommit, WhatsNew } from './types'

/**
 * "What's new since my last look": compares the branch tips saved when a repository
 * was last marked as seen with the tips now. Pure logic; git is asked by the main process.
 */

export interface TipChanges {
  /** new branches (remote ones if the repository has a remote, else local ones) */
  added: string[]
  /** branches that are gone (same rule) */
  removed: string[]
  /** branches whose commits are worth a look: new or moved, default branch first, then remote, then local */
  check: { name: string; tip: string }[]
}

/**
 * Which branches changed. `current` (the checked-out local branch) is left out of `check`:
 * what happens there you did yourself. Its remote counterpart still counts.
 */
export function tipChanges(seen: BranchTips, now: BranchTips, opts: { defaultBranch: string | null; current: string | null }): TipChanges {
  const hasRemote = Object.keys(now.remote).length > 0 || Object.keys(seen.remote).length > 0
  const side = hasRemote ? 'remote' : 'local'
  const added = Object.keys(now[side])
    .filter((n) => !(n in seen[side]))
    .sort()
  const removed = Object.keys(seen[side])
    .filter((n) => !(n in now[side]))
    .sort()

  const changed = (kind: 'local' | 'remote') =>
    Object.entries(now[kind])
      .filter(([name, tip]) => seen[kind][name] !== tip && !(kind === 'local' && name === opts.current))
      .map(([name, tip]) => ({ name, tip }))
      .sort((a, b) => a.name.localeCompare(b.name))
  const all = [...changed('remote'), ...changed('local')]
  const def = opts.defaultBranch
  const i = def ? all.findIndex((b) => b.name === def) : -1
  if (i > 0) all.unshift(...all.splice(i, 1))
  return { added, removed, check: all }
}

/** All tips of a saved state, without duplicates: what was already seen. */
export function seenTips(seen: BranchTips): string[] {
  return [...new Set([...Object.values(seen.local), ...Object.values(seen.remote)])]
}

/**
 * Puts the new commits per branch together. Branches come in the order of
 * `tipChanges().check`; a commit is counted once, for the first branch that has it.
 */
export function assembleNews(input: {
  since: number
  defaultBranch: string | null
  added: string[]
  removed: string[]
  branches: { name: string; commits: Omit<NewCommit, 'branch'>[] }[]
}): WhatsNew {
  const counted = new Set<string>()
  const onDefault: NewCommit[] = []
  const others: WhatsNew['others'] = []
  for (const b of input.branches) {
    const fresh = b.commits.filter((c) => !counted.has(c.hash)).map((c) => ({ ...c, branch: b.name }))
    for (const c of fresh) counted.add(c.hash)
    if (b.name === input.defaultBranch) onDefault.push(...fresh)
    else if (fresh.length) others.push({ branch: b.name, commits: fresh })
  }
  const all = [...onDefault, ...others.flatMap((o) => o.commits)]
  return {
    since: input.since,
    defaultBranch: input.defaultBranch,
    onDefault,
    others,
    added: input.added,
    removed: input.removed,
    byAuthor: groupByAuthor(all),
    hashes: all.map((c) => c.hash)
  }
}

/** New commits per author, the most active first; the same email counts as one person. */
export function groupByAuthor(commits: NewCommit[]): WhatsNew['byAuthor'] {
  const map = new Map<string, WhatsNew['byAuthor'][number]>()
  for (const c of commits) {
    const key = (c.email || c.author).toLowerCase()
    const a = map.get(key) ?? map.set(key, { author: c.author, email: c.email, count: 0, branches: [] }).get(key)!
    a.count++
    if (!a.branches.includes(c.branch)) a.branches.push(c.branch)
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.author.localeCompare(b.author))
}

export const isEmptyNews = (w: WhatsNew) => w.hashes.length === 0 && w.added.length === 0 && w.removed.length === 0
