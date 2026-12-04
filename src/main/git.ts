import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { simpleGit, type SimpleGit, type SimpleGitOptions } from 'simple-git'
import type {
  BisectState,
  BlameLine,
  BranchInfo,
  DeletedBranch,
  ReflogEntry,
  ReflogInfo,
  Commit,
  CommitDetails,
  CompareResult,
  DiffSource,
  FileChange,
  MergeMode,
  Operation,
  PatchMode,
  PullMode,
  PushMode,
  RefsInfo,
  RemoteInfo,
  RepoConfig,
  ResetMode,
  RepoInfo,
  RebaseStep,
  StashDetails,
  StashInfo,
  StatusInfo,
  Submodule,
  Worktree
} from '../shared/types'

const US = '\x1f' // field separator
const RS = '\x1e' // record separator
const LOG_FORMAT = ['%H', '%P', '%an', '%ae', '%at', '%D', '%s'].join('%x1f') + '%x1e'

function git(dir?: string, extra: Partial<SimpleGitOptions> = {}): SimpleGit {
  return simpleGit({ baseDir: dir, maxConcurrentProcesses: 6, trimmed: false, ...extra })
}

/** Progress reporting and cancelling for network commands. */
export interface RemoteOpts {
  signal?: AbortSignal
  onProgress?: (stage: string, percent: number) => void
}

function remoteGit(dir: string | undefined, o: RemoteOpts = {}): SimpleGit {
  return git(dir, {
    ...(o.onProgress ? { progress: ({ stage, progress }: { stage: string; progress: number }) => o.onProgress!(stage, progress) } : {}),
    ...(o.signal ? { abort: o.signal } : {}),
  })
}

function parseLog(out: string): Commit[] {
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

/** Quotes a value for the shell git uses to run editors and `exec` lines. */
const shq = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`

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

  static async init(dir: string): Promise<Repo> {
    await git(dir).init()
    return Repo.create(dir)
  }

  static async clone(url: string, parentDir: string, o: RemoteOpts = {}): Promise<Repo> {
    const name = basename(url.replace(/\/+$/, '')).replace(/\.git$/, '') || 'repo'
    const target = join(parentDir, name)
    await remoteGit(parentDir, o).clone(url, target)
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
    const [operation, bisect] = await Promise.all([this.operation(), this.bisectState()])
    return {
      branch: s.current,
      tracking: s.tracking,
      ahead: s.ahead,
      behind: s.behind,
      detached: s.detached,
      staged,
      unstaged,
      conflicted: s.conflicted,
      operation,
      bisect,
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
    return parseLog(out)
  }

  /** Pickaxe search: finds commits that added/removed a string (-S) or matching regex (-G). */
  async searchCode(query: string, regex: boolean, limit = 500): Promise<Commit[]> {
    if (!(await this.hasHead())) return []
    const flag = regex ? '-G' : '-S'
    const out = await this.g.raw(['log', `--format=${LOG_FORMAT}`, '--date-order', `-n${limit}`, flag, query, '--branches', '--remotes', '--tags', 'HEAD'])
    return parseLog(out)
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
    if (src.kind === 'stash') {
      const ref = `stash@{${src.index}}`
      const tracked = await this.g.raw(['diff', '--find-renames', `${ref}^1`, ref, '--', src.path]).catch(() => '')
      if (tracked.trim()) return tracked
      // Untracked files saved in the stash live in the 3rd parent commit (stash@{i}^3)
      const hasUntracked = await this.g.raw(['rev-parse', '--verify', '-q', `${ref}^3`]).then(() => true, () => false)
      if (hasUntracked) {
        return this.g.raw(['diff', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', `${ref}^3`, '--', src.path]).catch(() => '')
      }
      return ''
    }
    if (src.kind === 'compare') {
      const args = src.threeDot
        ? ['diff', '--find-renames', `${src.from}...${src.to}`, '--', src.path]
        : ['diff', '--find-renames', src.from, src.to, '--', src.path]
      return this.g.raw(args)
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
    const meta = await this.g.raw(['show', '-s', `--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1f%G?%x1f%GS%x1f%GK%x1f%b`, hash])
    const [h, parents, author, email, at, refs, subject, sigStatus, sigSigner, sigKey, body] = meta.split(US)
    const parentList = parents ? parents.split(' ') : []
    const nameStatus = parentList.length
      ? await this.g.raw(['diff', '--name-status', '-z', '--find-renames', parentList[0], h])
      : await this.g.raw(['diff-tree', '--root', '--no-commit-id', '-r', '--name-status', '-z', '--find-renames', h])
    const signature = sigStatus && sigStatus !== 'N' ? { status: sigStatus, signer: sigSigner ?? '', key: sigKey ?? '' } : null
    return {
      hash: h,
      parents: parentList,
      author,
      email,
      date: Number(at) * 1000,
      refs: refs ? refs.split(', ').filter(Boolean) : [],
      subject,
      body: (body ?? '').trim(),
      files: parseNameStatusZ(nameStatus),
      signature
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

  async commit(message: string, amend: boolean, sign = false): Promise<void> {
    const args = ['commit', '-m', message]
    if (amend) args.push('--amend')
    if (sign) args.push('-S')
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

  async merge(branch: string, mode: MergeMode = 'default'): Promise<string> {
    if (mode === 'squash') return this.g.raw(['merge', '--squash', branch])
    if (mode === 'no-ff') return this.g.raw(['merge', '--no-ff', '--no-edit', branch])
    return this.g.raw(['merge', '--no-edit', branch])
  }

  async fetch(o: RemoteOpts = {}): Promise<void> {
    await remoteGit(this.info.path, o).raw(['fetch', '--all', '--prune'])
  }

  async pull(mode: PullMode = 'ff-only', o: RemoteOpts = {}): Promise<void> {
    const args =
      mode === 'rebase'
        ? ['pull', '--rebase', '--autostash']
        : mode === 'merge'
          ? ['pull', '--no-rebase', '--no-edit']
          : ['pull', '--ff-only']
    await remoteGit(this.info.path, o).raw(args)
  }

  private async defaultRemote(): Promise<string> {
    const remotes = (await this.g.raw(['remote'])).split('\n').filter(Boolean)
    if (remotes.length === 0) throw new Error('Kein Remote konfiguriert.')
    return remotes.includes('origin') ? 'origin' : remotes[0]
  }

  async push(mode: PushMode = 'normal', o: RemoteOpts = {}): Promise<void> {
    const g = remoteGit(this.info.path, o)
    if (mode === 'tags') {
      const remote = await this.defaultRemote()
      await g.raw(['push', remote, '--tags'])
      return
    }
    const forceFlag = mode === 'force-with-lease' ? ['--force-with-lease'] : []
    const s = await this.g.status()
    if (!s.tracking && s.current) {
      const remote = await this.defaultRemote()
      await g.raw(['push', ...forceFlag, '-u', remote, s.current])
      return
    }
    await g.raw(['push', ...forceFlag])
  }

  async pushTag(name: string, remote?: string, o: RemoteOpts = {}): Promise<void> {
    const r = remote || (await this.defaultRemote())
    await remoteGit(this.info.path, o).raw(['push', r, `refs/tags/${name}`])
  }

  async deleteRemoteTag(name: string, remote?: string, o: RemoteOpts = {}): Promise<void> {
    const r = remote || (await this.defaultRemote())
    await remoteGit(this.info.path, o).raw(['push', r, '--delete', `refs/tags/${name}`])
  }

  async deleteRemoteBranch(remote: string, branch: string, o: RemoteOpts = {}): Promise<void> {
    await remoteGit(this.info.path, o).raw(['push', remote, '--delete', branch])
  }

  async stash(message: string, opts: { paths?: string[]; stagedOnly?: boolean } = {}): Promise<void> {
    const args = ['stash', 'push']
    if (opts.stagedOnly) args.push('--staged')
    else args.push('--include-untracked')
    if (message) args.push('-m', message)
    if (opts.paths?.length) args.push('--', ...opts.paths)
    await this.g.raw(args)
  }

  async stashApply(index: number, pop: boolean): Promise<void> {
    await this.g.raw(['stash', pop ? 'pop' : 'apply', `stash@{${index}}`])
  }

  async stashDrop(index: number): Promise<void> {
    await this.g.raw(['stash', 'drop', `stash@{${index}}`])
  }

  async stashDetails(index: number): Promise<StashDetails> {
    const ref = `stash@{${index}}`
    const meta = (await this.g.raw(['log', '-1', `--format=%H%x1f%gs`, ref])).trim()
    const [hash, message] = meta.split(US)
    const trackedOut = await this.g.raw(['diff', '--name-status', '-z', '--find-renames', `${ref}^1`, ref]).catch(() => '')
    const files = parseNameStatusZ(trackedOut)
    const hasUntracked = await this.g.raw(['rev-parse', '--verify', '-q', `${ref}^3`]).then(() => true, () => false)
    if (hasUntracked) {
      const untrackedOut = await this.g.raw(['diff-tree', '--no-commit-id', '-r', '--name-status', '-z', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', `${ref}^3`]).catch(() => '')
      for (const f of parseNameStatusZ(untrackedOut)) {
        files.push({ ...f, code: '?' })
      }
    }
    return { index, hash: hash ?? '', message: message ?? ref, files }
  }

  async stashBranch(index: number, name: string): Promise<void> {
    await this.g.raw(['stash', 'branch', name, `stash@{${index}}`])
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
    const args = ['cherry-pick', '--allow-empty']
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
  async mergeInto(source: string, target: string, mode: MergeMode = 'default'): Promise<void> {
    const { branch } = await this.snap()
    if (branch !== target) await this.g.raw(['checkout', target])
    await this.merge(source, mode)
  }

  /** Applies commit `hash` on `target`, checking out `target` first if needed. */
  async cherryPickTo(hash: string, target: string): Promise<void> {
    const { branch } = await this.snap()
    if (branch !== target) await this.g.raw(['checkout', target])
    await this.cherryPick(hash)
  }

  // ---- reflog ----------------------------------------------------------------

  /** Where HEAD has been, which of those commits no ref reaches any more, and deleted branches. */
  async reflog(limit = 300): Promise<ReflogInfo> {
    const out = await this.g
      .raw(['reflog', 'show', `-n${limit}`, '--date=unix', '--format=%H%x1f%gd%x1f%gs%x1f%s%x1e', 'HEAD'])
      .catch(() => '') // no commits yet
    const entries: ReflogEntry[] = []
    for (const rec of out.split('\x1e')) {
      const [hash, sel, gs, subject] = rec.replace(/^\n/, '').split('\x1f')
      if (!hash || gs === undefined) continue
      const at = /\{(\d+)\}/.exec(sel)
      const colon = gs.indexOf(': ')
      entries.push({
        hash,
        selector: `HEAD@{${entries.length}}`,
        action: colon === -1 ? gs : gs.slice(0, colon),
        message: colon === -1 ? '' : gs.slice(colon + 2),
        date: at ? Number(at[1]) * 1000 : 0,
        subject: subject ?? '',
        lost: false,
      })
    }
    if (entries.length === 0) return { entries, deleted: [] }

    const uniq = [...new Set(entries.map((e) => e.hash))]
    const unreachable = new Set(
      (await this.g.raw(['rev-list', ...uniq, '--not', '--all']).catch(() => '')).split('\n').filter(Boolean)
    )
    for (const e of entries) e.lost = unreachable.has(e.hash)

    const refs = new Set(
      (await this.g.raw(['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes', 'refs/tags']))
        .split('\n')
        .filter(Boolean)
    )
    const deleted: DeletedBranch[] = []
    const seen = new Set<string>()
    entries.forEach((e, i) => {
      const m = /^moving from (.+) to (.+)$/.exec(e.message)
      if (e.action !== 'checkout' || !m) return
      const name = m[1]
      const older = entries[i + 1]
      if (!older || seen.has(name) || refs.has(name) || /^[0-9a-f]{7,40}$/.test(name) || name.includes('~') || name.includes('^')) return
      seen.add(name)
      deleted.push({ name, hash: older.hash, date: e.date })
    })
    return { entries, deleted }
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

  /** One line about each side of a conflict: ours = HEAD, theirs = the commit being merged/picked/replayed. */
  async sideSummary(side: 'ours' | 'theirs'): Promise<string> {
    const refs = side === 'ours' ? ['HEAD'] : ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD']
    for (const ref of refs) {
      const line = await this.g.raw(['log', '-1', '--format=%h %s', ref]).then((x) => x.trim(), () => '')
      if (line) return line
    }
    return '(unbekannt)'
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

  // ---- file history and blame ------------------------------------------------

  /** Commits that changed a file, following renames. */
  async fileLog(path: string, limit = 500): Promise<Commit[]> {
    if (!(await this.hasHead())) return []
    return parseLog(await this.g.raw(['log', '--follow', `--format=${LOG_FORMAT}`, `-n${limit}`, '--', path]))
  }

  /** Who last changed each line; `rev` defaults to the working tree. */
  async blame(path: string, rev?: string): Promise<BlameLine[]> {
    const out = await this.g.raw(['blame', '--porcelain', ...(rev ? [rev] : []), '--', path])
    const info = new Map<string, { author: string; date: number; summary: string }>()
    const lines: BlameLine[] = []
    let cur: { hash: string; line: number } | null = null
    for (const l of out.split('\n')) {
      if (cur && l.startsWith('\t')) {
        const i = info.get(cur.hash) ?? { author: '', date: 0, summary: '' }
        lines.push({ line: cur.line, text: l.slice(1), hash: cur.hash, ...i })
        cur = null
        continue
      }
      const head = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l)
      if (head) {
        cur = { hash: head[1], line: Number(head[2]) }
        if (!info.has(cur.hash)) info.set(cur.hash, { author: '', date: 0, summary: '' })
        continue
      }
      if (!cur) continue
      const i = info.get(cur.hash)!
      if (l.startsWith('author ')) i.author = l.slice(7)
      else if (l.startsWith('author-time ')) i.date = Number(l.slice(12)) * 1000
      else if (l.startsWith('summary ')) i.summary = l.slice(8)
    }
    return lines
  }

  // ---- interactive rebase ----------------------------------------------------------

  private async parentOf(hash: string): Promise<string | null> {
    return this.g.raw(['rev-parse', '--verify', '-q', `${hash}^`]).then((x) => x.trim() || null, () => null)
  }

  /** Commits from `from` (inclusive) up to HEAD, oldest first. */
  async rebasePlan(from: string): Promise<Commit[]> {
    const { branch } = await this.snap()
    if (!branch) throw new Error('Interaktiver Rebase braucht einen ausgecheckten Branch.')
    try {
      await this.g.raw(['merge-base', '--is-ancestor', from, 'HEAD'])
    } catch {
      throw new Error(`Der Commit liegt nicht im aktuellen Branch „${branch}“.`)
    }
    const parent = await this.parentOf(from)
    const range = parent ? [`${parent}..HEAD`] : ['HEAD']
    if ((await this.g.raw(['rev-list', '--merges', ...range])).trim())
      throw new Error('Im Bereich liegen Merge-Commits – die kann der interaktive Rebase hier nicht umsortieren.')
    return parseLog(await this.g.raw(['log', '--reverse', `--format=${LOG_FORMAT}`, ...range]))
  }

  /** Rewrites the commits from `from` to HEAD as `steps` says (order, pick/reword/squash/fixup/drop). */
  async interactiveRebase(from: string, steps: RebaseStep[]): Promise<void> {
    if (await this.operation()) throw new Error('Erst den laufenden Merge/Rebase abschließen oder abbrechen.')
    const plan = await this.rebasePlan(from)
    const want = new Set(plan.map((c) => c.hash))
    if (steps.length !== want.size || !steps.every((s) => want.delete(s.hash)))
      throw new Error('Die Commit-Liste passt nicht mehr zum Branch – bitte neu öffnen.')
    const kept = steps.filter((s) => s.action !== 'drop')
    if (kept[0] && (kept[0].action === 'squash' || kept[0].action === 'fixup'))
      throw new Error('Der erste Commit kann nicht mit einem vorherigen zusammengefasst werden.')

    // The todo and reword messages live in .git so a rebase that stops on conflicts can go on later.
    const dir = join(this.gitDir, 'gitwerk-rebase')
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
    const todo: string[] = []
    for (const [i, s] of steps.entries()) {
      if (!['pick', 'reword', 'squash', 'fixup', 'drop'].includes(s.action)) throw new Error(`Ungültige Aktion: ${s.action}`)
      if (s.action === 'reword') {
        const msg = String(s.message ?? '').trim()
        if (!msg) throw new Error('Leere Commit-Nachricht beim Umbenennen.')
        const file = join(dir, `msg-${i}.txt`)
        await writeFile(file, msg + '\n')
        todo.push(`pick ${s.hash}`, `exec git commit --amend --allow-empty -q -F ${shq(file)}`)
      } else todo.push(`${s.action} ${s.hash}`)
    }
    const todoFile = join(dir, 'todo')
    await writeFile(todoFile, todo.join('\n') + '\n')

    const parent = await this.parentOf(from)
    // simple-git only passes guarded variables (GIT_*, EDITOR, …) that are named in allowEnvironment.
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(GIT_|EDITOR$|VISUAL$|PAGER$)/.test(k)) env[k] = v
    const g = simpleGit({
      baseDir: this.info.path,
      trimmed: false,
      allowEnvironment: ['GIT_SEQUENCE_EDITOR', 'GIT_EDITOR'],
      unsafe: { allowUnsafeEditor: true },
    }).env({
      ...env,
      GIT_SEQUENCE_EDITOR: `cp ${shq(todoFile)}`,
      // squash keeps the combined message git prepares
      GIT_EDITOR: 'true',
    })
    await g.raw(['rebase', '-i', '--keep-empty', '--autostash', ...(parent ? [parent] : ['--root'])])
    await rm(dir, { recursive: true, force: true })
  }

  // ---- worktrees and submodules ------------------------------------------------

  async worktrees(): Promise<Worktree[]> {
    const out = await this.g.raw(['worktree', 'list', '--porcelain'])
    const list: Worktree[] = []
    for (const block of out.split('\n\n')) {
      const fields = new Map(block.split('\n').filter(Boolean).map((l) => {
        const i = l.indexOf(' ')
        return i === -1 ? [l, ''] : [l.slice(0, i), l.slice(i + 1)]
      }))
      const path = fields.get('worktree')
      if (!path || fields.has('bare')) continue
      list.push({
        path,
        branch: fields.get('branch')?.replace(/^refs\/heads\//, '') ?? null,
        head: fields.get('HEAD') ?? '',
        current: resolve(path) === resolve(this.info.path),
        locked: fields.has('locked'),
      })
    }
    return list
  }

  async addWorktree(path: string, branch: string, create: boolean): Promise<void> {
    await this.g.raw(create ? ['worktree', 'add', '-b', branch, path] : ['worktree', 'add', path, branch])
  }

  async removeWorktree(path: string): Promise<void> {
    if (!(await this.worktrees()).some((w) => w.path === path && !w.current)) throw new Error(`Kein anderer Worktree: ${path}`)
    await this.g.raw(['worktree', 'remove', path])
  }

  async submodules(): Promise<Submodule[]> {
    const out = await this.g.raw(['submodule', 'status', '--recursive']).catch(() => '')
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const m = /^([ +\-U])([0-9a-f]+) (\S+)/.exec(l)
        return m ? { state: m[1] as Submodule['state'], sha: m[2], path: m[3] } : null
      })
      .filter((x): x is Submodule => !!x)
  }

  async updateSubmodules(o: RemoteOpts = {}): Promise<void> {
    await remoteGit(this.info.path, o).raw(['submodule', 'update', '--init', '--recursive'])
  }

  // ---- remotes, ranges --------------------------------------------------------------

  async remoteUrl(name = 'origin'): Promise<string | null> {
    return this.g.raw(['remote', 'get-url', name]).then((x) => x.trim() || null, () => null)
  }

  /** origin's default branch (origin/main), else a local main/master. */
  async defaultBranch(): Promise<string | null> {
    const head = await this.g.raw(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']).then((x) => x.trim(), () => '')
    if (head) return head
    for (const b of ['main', 'master', 'origin/main', 'origin/master']) {
      if (await this.g.raw(['rev-parse', '--verify', '-q', b]).then(() => true, () => false)) return b
    }
    return null
  }

  async mergeBase(a: string, b: string): Promise<string> {
    return (await this.g.raw(['merge-base', a, b])).trim()
  }

  /** Log messages and diff of `from..to` for summaries. */
  async rangeText(from: string | null, to: string): Promise<{ log: string; stat: string; diff: string }> {
    const range = from ? `${from}..${to}` : to
    const [log, stat, diff] = await Promise.all([
      this.g.raw(['log', '--no-merges', '--format=- %h %s%n%w(0,2,2)%b', range]),
      from ? this.g.raw(['diff', '--stat', from, to]) : this.g.raw(['show', '--stat', '--format=', to]),
      from ? this.g.raw(['diff', '--no-color', '--no-ext-diff', from, to]) : Promise.resolve(''),
    ])
    return { log, stat, diff }
  }

  // ---- splitting the working tree into commits ----------------------------------

  /** All uncommitted changes as one diff against HEAD (no rename detection) plus the untracked files. */
  async workingChanges(): Promise<{ diff: string; untracked: string[] }> {
    if (!(await this.hasHead())) throw new Error('Das Repository hat noch keinen Commit.')
    const [diff, untracked] = await Promise.all([
      this.g.raw(['diff', 'HEAD', '--no-renames', '--no-color', '--no-ext-diff']),
      this.g.raw(['ls-files', '--others', '--exclude-standard', '-z']),
    ])
    return { diff, untracked: untracked.split('\0').filter(Boolean) }
  }

  /** Index back to HEAD; the working tree is kept. */
  async unstageAll(): Promise<void> {
    await this.g.raw(['reset', '-q'])
  }

  // ---- partial staging -------------------------------------------------------

  /**
   * Applies a (partial) patch: stage = index forward, unstage = index reverse,
   * discard = working tree reverse.
   */
  async applyPatch(patch: string, mode: PatchMode): Promise<void> {
    const added = mode === 'stage' ? await this.prepareNewFile(patch) : null
    if (added) patch = added.patch
    try {
      await this.applyRaw(patch, mode)
    } catch (e) {
      if (added) await this.g.raw(['rm', '--cached', '-q', '--', added.path]).catch(() => {})
      throw e
    }
  }

  /**
   * Some lines of a file git does not know yet: register it with `git add -N`
   * (empty in the index) and turn the patch into a change of that empty file.
   */
  private async prepareNewFile(patch: string): Promise<{ path: string; patch: string } | null> {
    const lines = patch.split('\n')
    const minus = lines.findIndex((l) => l.startsWith('--- '))
    if (minus === -1 || lines[minus] !== '--- /dev/null') return null
    const plus = /^\+\+\+ b\/(.*)$/.exec(lines[minus + 1] ?? '')
    if (!plus) return null
    const path = plus[1]
    const known = await this.g.raw(['ls-files', '--', path]).then((o) => o.trim() !== '')
    if (known) return null
    await this.g.raw(['add', '-N', '--', path])
    const out = lines
      .filter((l, i) => i > minus || !/^new file/.test(l))
      .map((l) => (l === '--- /dev/null' ? `--- a/${path}` : l))
    return { path, patch: out.join('\n') }
  }

  private async applyRaw(patch: string, mode: PatchMode): Promise<void> {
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

  // ---- bisect ---------------------------------------------------------------

  async bisectState(): Promise<BisectState | null> {
    const active = await access(join(this.gitDir, 'BISECT_START')).then(() => true, () => false)
    if (!active) return null
    const [head, refOut] = await Promise.all([
      this.g.raw(['rev-parse', '--verify', '-q', 'HEAD']).then((x) => x.trim() || null, () => null),
      this.g.raw(['for-each-ref', '--format=%(refname)%1f%(objectname)', 'refs/bisect']).catch(() => ''),
    ])
    const bad: string[] = []
    const good: string[] = []
    const skipped: string[] = []
    for (const line of refOut.split('\n').filter(Boolean)) {
      const [name, sha] = line.split(US)
      if (!name || !sha) continue
      if (name === 'refs/bisect/bad') bad.push(sha)
      else if (name.startsWith('refs/bisect/good-')) good.push(sha)
      else if (name.startsWith('refs/bisect/skip-')) skipped.push(sha)
    }
    let remaining: number | null = null
    let steps: number | null = null
    if (bad.length && good.length) {
      const countStr = await this.g
        .raw(['rev-list', '--count', bad[0], '--not', ...good])
        .then((x) => x.trim(), () => '')
      const n = Number(countStr)
      if (!Number.isNaN(n)) {
        remaining = Math.max(0, n - 1)
        steps = remaining > 0 ? Math.ceil(Math.log2(remaining + 1)) : 0
      }
    }
    return { current: head, bad, good, skipped, remaining, steps }
  }

  async bisectStart(bad: string, good: string): Promise<string> {
    return (await this.g.raw(['bisect', 'start', bad, good])).trim()
  }

  async bisectMark(mark: 'good' | 'bad' | 'skip'): Promise<string> {
    return (await this.g.raw(['bisect', mark])).trim()
  }

  async bisectReset(): Promise<void> {
    await this.g.raw(['bisect', 'reset'])
  }

  // ---- compare two refs/commits ---------------------------------------------

  async compare(from: string, to: string, threeDot = false): Promise<CompareResult> {
    const diffArgs = threeDot
      ? ['diff', '--name-status', '-z', '--find-renames', `${from}...${to}`]
      : ['diff', '--name-status', '-z', '--find-renames', from, to]
    const [nameStatus, logOut] = await Promise.all([
      this.g.raw(diffArgs),
      this.g.raw(['log', `--format=${LOG_FORMAT}`, '--date-order', '-n500', `${from}..${to}`]).catch(() => ''),
    ])
    return { from, to, threeDot, files: parseNameStatusZ(nameStatus), commits: parseLog(logOut) }
  }

  // ---- restore single file & .gitignore -------------------------------------

  async restoreFileFrom(ref: string, path: string): Promise<void> {
    await this.g.raw(['checkout', ref, '--', path])
  }

  async addToGitignore(pattern: string): Promise<void> {
    const clean = pattern.trim()
    if (!clean) throw new Error('Leeres .gitignore-Muster.')
    const file = join(this.info.path, '.gitignore')
    let existing = ''
    try {
      existing = await readFile(file, 'utf8')
    } catch {
      // file does not exist yet
    }
    const lines = existing.split(/\r?\n/)
    if (lines.some((l) => l.trim() === clean)) return
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
    await writeFile(file, existing + prefix + clean + '\n')
  }

  // ---- remote management ----------------------------------------------------

  async remoteList(): Promise<RemoteInfo[]> {
    const out = await this.g.raw(['remote', '-v']).catch(() => '')
    const map = new Map<string, RemoteInfo>()
    for (const line of out.split('\n').filter(Boolean)) {
      const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line)
      if (!m) continue
      const [, name, url, kind] = m
      const entry = map.get(name) ?? { name, fetchUrl: '', pushUrl: '' }
      if (kind === 'fetch') entry.fetchUrl = url
      else entry.pushUrl = url
      map.set(name, entry)
    }
    return [...map.values()]
  }

  async remoteAdd(name: string, url: string): Promise<void> {
    await this.g.raw(['remote', 'add', name, url])
  }

  async remoteSetUrl(name: string, url: string): Promise<void> {
    await this.g.raw(['remote', 'set-url', name, url])
  }

  async remoteRename(oldName: string, newName: string): Promise<void> {
    await this.g.raw(['remote', 'rename', oldName, newName])
  }

  async remoteRemove(name: string): Promise<void> {
    await this.g.raw(['remote', 'remove', name])
  }

  // ---- repo config (identity & signing) -------------------------------------

  private async getConfig(key: string): Promise<string> {
    return this.g.raw(['config', '--get', key]).then((x) => x.trim(), () => '')
  }

  async repoConfig(): Promise<RepoConfig> {
    const [userName, userEmail, gpgSignStr, signingKey, gpgFormat] = await Promise.all([
      this.getConfig('user.name'),
      this.getConfig('user.email'),
      this.getConfig('commit.gpgsign'),
      this.getConfig('user.signingkey'),
      this.getConfig('gpg.format'),
    ])
    return {
      userName,
      userEmail,
      gpgSign: gpgSignStr === 'true',
      signingKey,
      gpgFormat: gpgFormat || 'openpgp',
    }
  }

  async setRepoConfig(cfg: Partial<RepoConfig>): Promise<void> {
    const setOrUnset = async (key: string, val: string | undefined) => {
      if (val === undefined) return
      const v = val.trim()
      if (v) await this.g.raw(['config', '--local', key, v])
      else await this.g.raw(['config', '--local', '--unset', key]).catch(() => {})
    }
    await setOrUnset('user.name', cfg.userName)
    await setOrUnset('user.email', cfg.userEmail)
    if (cfg.gpgSign !== undefined) {
      await this.g.raw(['config', '--local', 'commit.gpgsign', cfg.gpgSign ? 'true' : 'false'])
    }
    await setOrUnset('user.signingkey', cfg.signingKey)
    if (cfg.gpgFormat !== undefined && cfg.gpgFormat.trim()) {
      await this.g.raw(['config', '--local', 'gpg.format', cfg.gpgFormat.trim()])
    }
  }

  // ---- patch export & import ------------------------------------------------

  async formatPatch(hash: string): Promise<string> {
    return this.g.raw(['format-patch', '-1', '--stdout', hash])
  }

  async applyPatchFile(filePath: string, asCommit: boolean): Promise<void> {
    if (asCommit) await this.g.raw(['am', filePath])
    else await this.g.raw(['apply', filePath])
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

// ---- global identity ---------------------------------------------------------

/**
 * Which config file the identity is read from and written to: the global one, or
 * GITWERK_GIT_CONFIG (tests must never touch the user's ~/.gitconfig; simple-git does
 * not pass GIT_CONFIG_GLOBAL on to git, so that variable cannot be used).
 */
const identityScope = () => (process.env.GITWERK_GIT_CONFIG ? ['--file', process.env.GITWERK_GIT_CONFIG] : ['--global'])

/** user.name / user.email from the global git config ("" if not set). */
export async function globalIdentity(): Promise<{ name: string; email: string }> {
  const g = simpleGit()
  const get = (key: string) => g.raw(['config', ...identityScope(), '--get', key]).then((o) => o.trim(), () => '')
  const [name, email] = await Promise.all([get('user.name'), get('user.email')])
  return { name, email }
}

export async function setGlobalIdentity(name: string, email: string): Promise<void> {
  const n = name.trim()
  const e = email.trim()
  if (!n || /[\n<>]/.test(n)) throw new Error('Bitte einen Namen ohne Zeilenumbrüche und spitze Klammern eingeben.')
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(e)) throw new Error('Bitte eine gültige E-Mail-Adresse eingeben.')
  const g = simpleGit()
  await g.raw(['config', ...identityScope(), 'user.name', n])
  await g.raw(['config', ...identityScope(), 'user.email', e])
}
