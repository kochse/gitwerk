import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SnapshotEntry } from '../shared/types'

const MAX_SNAPSHOTS = 60

/**
 * Persistent operation-log / safety net per repository.
 * Stores metadata on disk (survives app restarts) and references invisible Git
 * tree snapshots created with `git stash create` so even discarded working-tree
 * edits or failed rebases can be recovered with one click.
 */
export class SnapshotStore {
  private readonly file: string

  constructor(storeDir: string, repoPath: string) {
    const hash = createHash('sha256').update(repoPath).digest('hex').slice(0, 16)
    this.file = join(storeDir, `${hash}.json`)
  }

  async list(): Promise<SnapshotEntry[]> {
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as SnapshotEntry[]) : []
    } catch {
      return []
    }
  }

  async record(entry: Omit<SnapshotEntry, 'id' | 'timestamp'>): Promise<SnapshotEntry> {
    const items = await this.list()
    const full: SnapshotEntry = {
      ...entry,
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
    }
    const next = [full, ...items].slice(0, MAX_SNAPSHOTS)
    await mkdir(join(this.file, '..'), { recursive: true })
    await writeFile(this.file, JSON.stringify(next, null, 2), 'utf8')
    return full
  }

  async get(id: string): Promise<SnapshotEntry | null> {
    const items = await this.list()
    return items.find((e) => e.id === id) ?? null
  }
}
