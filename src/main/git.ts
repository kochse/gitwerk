import { access, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { simpleGit, type SimpleGit } from 'simple-git'
import type {
  BranchInfo,
  Commit,
  CommitDetails,
  DiffSource,
  FileChange,
  Operation,
  PatchMode,
  RefsInfo,
  ResetMode,
  RepoInfo,
  StashInfo,
  StatusInfo
} from '../shared/types'

const US = '\x1f' // field separator
const RS = '\x1e' // record separator
const LOG_FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%D', '%s'].join('%x1f') + '%x1e'

function git(dir?: string): SimpleGit {
  return simpleGit({ baseDir: dir, maxConcurrentProcesses: 6, trimmed: false })
}

/** Where HEAD points: the commit and, unless detached, the branch. */
export interface Snap {
  head: string | null
  branch: string | null
}

export class Repo {
  readonly info: RepoInfo
  private g: SimpleGit
  private gitDir = ''

  private constructor(path: string) {
    this.info = { path, name: basename(path) }
    this.g = git(path)
  }

  private static async create(path: string): Promise<Repo> {
    const r = new Repo(path)
    r.gitDir = (await r.g.raw(['rev-parse', '--absolute-git-dir'])).trim()
    return r
  }

  static async open(dir: string): Promise<Repo> {
    const top = (await git(dir).revparse(['--show-toplevel'])).trim()
    return Repo.create(top)
  }

  static async clone(url: string, parentDir: string): Promise<Repo> {
    const name = basename(url.replace(/\/+$/, '')).replace(/\.git$/, '') || 'repo'
    const target = join(parentDir, name)
    await git(parentDir).clone(url, target)
    return Repo.create(target)
  }

  private async hasHead(): Promise<boolean> {
    try {
      await this.g.raw(['rev-parse', '--verify', '-q', 'HEAD'])
      return true
    } catch {
      return false
    }
  }

  async status(): Promise<StatusInfo> {
    const s = await this.g.status(['--untracked-files=all'])
    const staged: FileChange[] = []
    const unstaged: FileChange[] = []
    for (const f of s.files) {
      if (s.conflicted.includes(f.path)) continue
      if (f.index === '?' && f.working_dir === '?') {
        unstaged.push({ path: f.path, code: '?' })
        continue
      }
      if (f.index && f.index !== ' ') staged.push({ path: f.path, from: f.from, code: f.index })
      if (f.working_dir && f.working_dir !== ' ') unstaged.push({ path: f.path, code: f.working_dir })
    }
    return {
      branch: s.current,
      tracking: s.tracking,
      ahead: s.ahead,
      behind: s.behind,
      detached: s.detached,
      staged,
      unstaged,
      conflicted: s.conflicted,
      operation: await this.operation(),
      undo: null
    }
  }

  async log(all: boolean, limit: number): Promise<Commit[]> {
    if (!(await this.hasHead()) && !all) return []
    const args = ['log', `--format=${LOG_FORMAT}`, '--date-order', `-n${limit}`]
    if (all) args.push('--branches', '--remotes', '--tags', 'HEAD')
    else args.push('HEAD')
    let out: string
    try {
      out = await this.g.raw(args)
    } catch (e) {
      // Empty repository: no commits on any ref yet.
      if (String(e).includes('does not have any commits')) return []
      throw e
    }
    return out
      .split(RS)
      .map((r) => r.replace(/^\n/, ''))
      .filter(Boolean)
      .map((r) => {
        const [hash, parents, author, email, at, refs, subject] = r.split(US)
        return {
          hash,
          parents: parents ? parents.split(' ') : [],
          author,
          email,
          date: Number(at) * 1000,
          refs: refs ? refs.split(', ').filter((x) => x && x !== 'origin/HEAD') : [],
          subject: subject ?? ''
        }
      })
  }

  async refs(): Promise<RefsInfo> {
    const [branchOut, tagOut, remoteOut, stashOut] = await Promise.all([
      this.g.raw([
        'for-each-ref',
        '--format=%(HEAD)%1f%(refname)%1f%(objectname:short)',
        'refs/heads',
        'refs/remotes'
      ]),
      this.g.raw(['tag', '--sort=-creatordate']),
      this.g.raw(['remote']),
      this.g.raw(['stash', 'list', `--format=%gd${'%x1f'}%H${'%x1f'}%gs`])
    ])
    const branches: BranchInfo[] = branchOut
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [head, ref, commit] = l.split(US)
        const remote = ref.startsWith('refs/remotes/')
        return {
          name: ref.replace(/^refs\/(heads|remotes)\//, ''),
          current: head === '*',
          remote,
          commit
        }
      })
      .filter((b) => !(b.remote && b.name.endsWith('/HEAD')))
    const stashes: StashInfo[] = stashOut
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [ref, hash, message] = l.split(US)
        return { index: Number(/\{(\d+)\}/.exec(ref)?.[1] ?? 0), hash, message }
      })
    return {
      branches,
      tags: tagOut.split('\n').filter(Boolean),
      remotes: remoteOut.split('\n').filter(Boolean),
      stashes
    }
  }

  async diff(src: DiffSource): Promise<string> {
    if (src.kind === 'commit') {
      const parents = (await this.g.raw(['rev-list', '--parents', '-n1', src.hash])).trim().split(' ').slice(1)
      if (parents.length === 0) {
        return this.g.raw(['show', '--format=', '--find-renames', src.hash, '--', src.path])
      }
      return this.g.raw(['diff', '--find-renames', parents[0], src.hash, '--', src.path])
    }
    if (src.untracked) return this.untrackedDiff(src.path)
    const args = ['diff', '--find-renames']
    if (src.staged) args.push('--cached')
    args.push('--', src.path)
    return this.g.raw(args)
  }

  /** Builds a unified diff for a file git does not know about yet. */
  private async untrackedDiff(path: string): Promise<string> {
    const full = join(this.info.path, path)
    const st = await stat(full)
    if (st.isDirectory()) return ''
    if (st.size > 2_000_000) return `Binary files /dev/null and b/${path} differ\n`
    const buf = await readFile(full)
    if (buf.includes(0)) return `Binary files /dev/null and b/${path} differ\n`
    const text = buf.toString('utf8')
    const lines = text.split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    const header = `diff --git a/${path} b/${path}\nnew file\n--- /dev/null\n+++ b/${path}\n`
    if (lines.length === 0) return header
    return header + `@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => '+' + l).join('\n') + '\n'
  }

  async commitDetails(hash: string): Promise<CommitDetails> {
    const meta = await this.g.raw(['show', '-s', `--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1f%b`, hash])
    const [h, parents, author, email, at, refs, subject, body] = meta.split(US)
    const parentList = parents ? parents.split(' ') : []
    const nameStatus = parentList.length
      ? await this.g.raw(['diff', '--name-status', '-z', '--find-renames', parentList[0], h])
      : await this.g.raw(['diff-tree', '--root', '--no-commit-id', '-r', '--name-status', '-z', '--find-renames', h])
    return {
      hash: h,
      parents: parentList,
      author,
      email,
      date: Number(at) * 1000,
      refs: refs ? refs.split(', ').filter(Boolean) : [],
      subject,
      body: (body ?? '').trim(),
      files: parseNameStatusZ(nameStatus)
    }
  }

  async stage(paths: string[]): Promise<void> {
    await this.g.raw(['add', '-A', '--', ...paths])
  }

  async unstage(paths: string[]): Promise<void> {
    if (await this.hasHead()) await this.g.raw(['reset', '-q', 'HEAD', '--', ...paths])
    else await this.g.raw(['rm', '--cached', '-r', '-q', '--', ...paths])
  }

  async discard(file: FileChange): Promise<void> {
    if (file.code === '?') await this.g.raw(['clean', '-f', '--', file.path])
    else await this.g.raw(['checkout', '--', file.path])
  }

  async commit(message: string, amend: boolean): Promise<void> {
    const args = ['commit', '-m', message]
    if (amend) args.push('--amend')
    await this.g.raw(args)
  }

  async lastMessage(): Promise<string> {
    if (!(await this.hasHead())) return ''
    return (await this.g.raw(['log', '-1', '--format=%B'])).trim()
  }

  async checkout(name: string, isRemote: boolean): Promise<void> {
    if (isRemote) {
      // origin/feature -> local tracking branch "feature"
      const local = name.split('/').slice(1).join('/')
      const exists = (await this.g.raw(['branch', '--list', local])).trim()
      if (exists) await this.g.raw(['checkout', local])
      else await this.g.raw(['checkout', '-b', local, '--track', name])
      return
    }
    await this.g.raw(['checkout', name])
  }

  async createBranch(name: string, checkout: boolean): Promise<void> {
    if (checkout) await this.g.raw(['checkout', '-b', name])
    else await this.g.raw(['branch', name])
  }

  async deleteBranch(name: string): Promise<void> {
    await this.g.raw(['branch', '-d', name])
  }

  async merge(branch: string): Promise<string> {
    return this.g.raw(['merge', '--no-edit', branch])
  }

  async fetch(): Promise<void> {
    await this.g.raw(['fetch', '--all', '--prune'])
  }

  async pull(): Promise<void> {
    await this.g.raw(['pull', '--ff-only'])
  }

  async push(): Promise<void> {
    const s = await this.g.status()
    if (!s.tracking && s.current) {
      const remotes = (await this.g.raw(['remote'])).split('\n').filter(Boolean)
      if (remotes.length === 0) throw new Error('Kein Remote konfiguriert.')
      const remote = remotes.includes('origin') ? 'origin' : remotes[0]
      await this.g.raw(['push', '-u', remote, s.current])
      return
    }
    await this.g.raw(['push'])
  }

  async stash(message: string): Promise<void> {
    const args = ['stash', 'push', '--include-untracked']
    if (message) args.push('-m', message)
    await this.g.raw(args)
  }

  async stashApply(index: number, pop: boolean): Promise<void> {
    await this.g.raw(['stash', pop ? 'pop' : 'apply', `stash@{${index}}`])
  }

  async stashDrop(index: number): Promise<void> {
    await this.g.raw(['stash', 'drop', `stash@{${index}}`])
  }

  // ---- HEAD and refs -------------------------------------------------------

  async snap(): Promise<Snap> {
    const [head, branch] = await Promise.all([
      this.g.raw(['rev-parse', '--verify', '-q', 'HEAD']).then((x) => x.trim() || null, () => null),
      this.g.raw(['symbolic-ref', '--short', '-q', 'HEAD']).then((x) => x.trim() || null, () => null)
    ])
    return { head, branch }
  }

  /** Object a ref points to (for annotated tags: the tag object). */
  async refSha(ref: string): Promise<string> {
    return (await this.g.raw(['rev-parse', '--verify', '-q', ref])).trim()
  }

  /** Checks out what a snapshot pointed to. */
  async restore(s: Snap): Promise<void> {
    if (s.branch) await this.g.raw(['checkout', s.branch])
    else if (s.head) await this.g.raw(['checkout', '--detach', s.head])
  }

  async checkoutCommit(hash: string): Promise<void> {
    await this.g.raw(['checkout', '--detach', hash])
  }

  async createBranchAt(name: string, at: string, checkout: boolean): Promise<void> {
    if (checkout) await this.g.raw(['checkout', '-b', name, at])
    else await this.g.raw(['branch', name, at])
  }

  async forceDeleteBranch(name: string): Promise<void> {
    await this.g.raw(['branch', '-D', name])
  }

  async renameBranch(from: string, to: string): Promise<void> {
    await this.g.raw(['branch', '-m', from, to])
  }

  async createTag(name: string, at: string, message: string): Promise<void> {
    if (message) await this.g.raw(['tag', '-a', name, '-m', message, at])
    else await this.g.raw(['tag', name, at])
  }

  async deleteTag(name: string): Promise<void> {
    await this.g.raw(['tag', '-d', name])
  }

  async setRef(ref: string, sha: string): Promise<void> {
    await this.g.raw(['update-ref', ref, sha])
  }

  // ---- history rewriting ---------------------------------------------------

  private async isMerge(hash: string): Promise<boolean> {
    return (await this.g.raw(['rev-list', '--parents', '-n1', hash])).trim().split(' ').length > 2
  }

  async cherryPick(hash: string): Promise<void> {
    const args = ['cherry-pick']
    if (await this.isMerge(hash)) args.push('-m', '1')
    await this.g.raw([...args, hash])
  }

  async revert(hash: string): Promise<void> {
    const args = ['revert', '--no-edit']
    if (await this.isMerge(hash)) args.push('-m', '1')
    await this.g.raw([...args, hash])
  }

  async reset(hash: string, mode: ResetMode | 'keep'): Promise<void> {
    await this.g.raw(['reset', `--${mode}`, hash])
  }

  /** Rebases `branch` (default: the current one) onto `onto`. */
  async rebase(onto: string, branch?: string): Promise<void> {
    await this.g.raw(branch ? ['rebase', onto, branch] : ['rebase', onto])
  }

  /** Merges `source` into `target`, checking out `target` first if needed. */
  async mergeInto(source: string, target: string): Promise<void> {
    const { branch } = await this.snap()
    if (branch !== target) await this.g.raw(['checkout', target])
    await this.g.raw(['merge', '--no-edit', source])
  }

  // ---- merge / rebase / cherry-pick in progress -----------------------------

  async operation(): Promise<Operation> {
    const has = (p: string) => access(join(this.gitDir, p)).then(() => true, () => false)
    if ((await has('rebase-merge')) || (await has('rebase-apply'))) return 'rebase'
    if (await has('MERGE_HEAD')) return 'merge'
    if (await has('CHERRY_PICK_HEAD')) return 'cherry-pick'
    if (await has('REVERT_HEAD')) return 'revert'
    return null
  }

  async abortOperation(): Promise<void> {
    const op = await this.operation()
    if (!op) throw new Error('Es läuft kein Merge, Rebase oder Cherry-Pick.')
    await this.g.raw([op, '--abort'])
  }

  async continueOperation(): Promise<void> {
    const op = await this.operation()
    if (!op) throw new Error('Es läuft kein Merge, Rebase oder Cherry-Pick.')
    // The commit message is taken as git prepared it; no editor opens.
    const g = simpleGit({ baseDir: this.info.path, trimmed: false, unsafe: { allowUnsafeEditor: true } })
    await g.raw(['-c', 'core.editor=true', op, '--continue'])
  }

  /** Resolves a conflicted file by taking one side completely. */
  async resolveConflict(path: string, side: 'ours' | 'theirs'): Promise<void> {
    try {
      await this.g.raw(['checkout', `--${side}`, '--', path])
      await this.g.raw(['add', '--', path])
    } catch (e) {
      // The chosen side deleted the file.
      if (!/does not have/.test(String(e))) throw e
      await this.g.raw(['rm', '-q', '--', path])
    }
  }

  private safePath(path: string): string {
    const full = resolve(this.info.path, path)
    if (!full.startsWith(this.info.path + sep)) throw new Error(`Ungültiger Pfad: ${path}`)
    return full
  }

  async readWorkFile(path: string): Promise<string> {
    return readFile(this.safePath(path), 'utf8')
  }

  /** Writes the resolved content and marks the file as resolved. */
  async saveResolved(path: string, content: string): Promise<void> {
    await writeFile(this.safePath(path), content)
    await this.g.raw(['add', '--', path])
  }

  // ---- input for AI commit messages ------------------------------------------

  /** What the next commit would contain: staged changes, plus the last commit when amending. */
  async commitPreview(amend: boolean): Promise<{ stat: string; diff: string }> {
    let base: string[] = ['--cached']
    if (amend) {
      const parent = await this.g.raw(['rev-parse', '--verify', '-q', 'HEAD~1']).then((x) => x.trim(), () => '')
      base = parent ? ['--cached', parent] : ['--cached', '--root']
    }
    if (!(await this.hasHead())) base = ['--cached', '--root']
    const [stat, diff] = await Promise.all([
      this.g.raw(['diff', ...base, '--stat', '--find-renames']),
      this.g.raw(['diff', ...base, '--find-renames', '--no-color', '--no-ext-diff']),
    ])
    return { stat, diff }
  }

  async recentSubjects(n: number): Promise<string[]> {
    if (!(await this.hasHead())) return []
    return (await this.g.raw(['log', `-n${n}`, '--no-merges', '--format=%s'])).split('\n').filter(Boolean)
  }

  // ---- partial staging -------------------------------------------------------

  /**
   * Applies a (partial) patch: stage = index forward, unstage = index reverse,
   * discard = working tree reverse.
   */
  async applyPatch(patch: string, mode: PatchMode): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'gitwerk-'))
    const file = join(dir, 'change.patch')
    try {
      await writeFile(file, patch)
      const args = ['apply', '--recount', '--whitespace=nowarn']
      if (mode !== 'discard') args.push('--cached')
      if (mode !== 'stage') args.push('--reverse')
      await this.g.raw([...args, file])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

function parseNameStatusZ(out: string): FileChange[] {
  const parts = out.split('\0').filter((p) => p !== '')
  const files: FileChange[] = []
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++]
    const code = status[0]
    if (code === 'R' || code === 'C') {
      const from = parts[i++]
      const to = parts[i++]
      files.push({ path: to, from, code })
    } else {
      files.push({ path: parts[i++], code })
    }
  }
  return files
}
