import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Repo } from './git'
import { assembleNews, isEmptyNews, seenTips, tipChanges } from '../shared/whatsnew.ts'
import type { SeenState, WhatsNew } from '../shared/types'

/**
 * Remembers per repository when and at which branch tips it was last looked at
 * (seen.json in the settings folder).
 */
export class SeenStore {
  private cache: Record<string, SeenState> | null = null
  readonly file: string
  constructor(file: string) {
    this.file = file
  }

  private async all(): Promise<Record<string, SeenState>> {
    if (this.cache) return this.cache
    try {
      this.cache = JSON.parse(await readFile(this.file, 'utf8')) as Record<string, SeenState>
    } catch {
      this.cache = {}
    }
    return this.cache
  }

  async get(path: string): Promise<SeenState | null> {
    return (await this.all())[path] ?? null
  }

  async set(path: string, state: SeenState): Promise<void> {
    const all = await this.all()
    all[path] = state
    await mkdir(dirname(this.file), { recursive: true })
    await writeFile(this.file, JSON.stringify(all))
  }
}

/** The current branch tips as "seen now". */
export async function markSeen(store: SeenStore, r: Repo): Promise<void> {
  await store.set(r.info.path, { at: Date.now(), tips: await r.branchTips() })
}

/**
 * What changed since the last look; null if nothing did. The first look at a
 * repository only remembers the tips.
 */
export async function whatsNew(store: SeenStore, r: Repo): Promise<WhatsNew | null> {
  const seen = await store.get(r.info.path)
  if (!seen) {
    await markSeen(store, r)
    return null
  }
  const [now, defaultBranch, snap] = await Promise.all([r.branchTips(), r.defaultBranch(), r.snap()])
  const changes = tipChanges(seen.tips, now, { defaultBranch, current: snap.branch })
  const exclude = seenTips(seen.tips)
  const branches = await Promise.all(changes.check.map(async (b) => ({ name: b.name, commits: await r.newCommits(b.tip, exclude) })))
  const news = assembleNews({ since: seen.at, defaultBranch, added: changes.added, removed: changes.removed, branches })
  return isEmptyNews(news) ? null : news
}

/** Log text of everything new, plus stat and diff of the default branch, for a Claude summary. */
export async function newsText(store: SeenStore, r: Repo): Promise<{ log: string; stat: string; diff: string } | null> {
  const seen = await store.get(r.info.path)
  if (!seen) return null
  const [now, defaultBranch, snap] = await Promise.all([r.branchTips(), r.defaultBranch(), r.snap()])
  const changes = tipChanges(seen.tips, now, { defaultBranch, current: snap.branch })
  const log = await r.newLogText([...new Set(changes.check.map((b) => b.tip))], seenTips(seen.tips))
  if (!log.trim()) return null
  const def = defaultBranch ? changes.check.find((b) => b.name === defaultBranch) : undefined
  const from = def && defaultBranch ? (seen.tips.remote[defaultBranch] ?? seen.tips.local[defaultBranch]) : undefined
  const t = def && from ? await r.rangeText(from, def.tip).catch(() => null) : null
  return { log, stat: t?.stat ?? '', diff: t?.diff ?? '' }
}
