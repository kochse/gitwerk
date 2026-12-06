import { access, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { exec, execFile } from 'node:child_process'
import { simpleGit, type SimpleGit, type SimpleGitOptions } from 'simple-git'
import { tr } from '../shared/i18n.ts'
import { cleanTemplate, DEFAULT_TYPES, parseTypes } from '../shared/convention.ts'
import {
  blockBases,
  blockRanges,
  conflictKind,
  lockfileTool,
  messageWithNotes,
  parseConflicts,
  prNumberIn,
  resolveTrivial,
  trivialResolution,
  type Part
} from '../shared/conflict.ts'
import type {
  RepoSummary,
  BisectInfo,
  BlameLine,
  BranchStack,
  CommitConvention,
  CommitRules,
  ConflictPreview,
  ConflictPreviewOp,
  ConventionKind,
  ConflictStages,
  ConflictContext,
  CommitRef,
  MergeCheckResult,
  MergeOverview,
  DiffOptions,
  ImagePair,
  LfsInfo,
  PickaxeMode,
  PullMode,
  SigningConfig,
  SnapshotEntry,
  StackBranch,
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
  BranchTips,
  NewCommit,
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
    ...(o.signal ? { abort: o.signal } : {})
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
    await this.addLineCounts(staged, unstaged)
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
      undo: null,
      bisect: await this.bisect().catch(() => null)
    }
  }

  /** Fills in added/deleted lines per file (git diff --numstat); errors leave them out. */
  private async addLineCounts(staged: FileChange[], unstaged: FileChange[]): Promise<void> {
    const [cached, work] = await Promise.all([
      staged.length ? this.g.raw(['diff', '--cached', '--numstat', '-z', '--find-renames']).catch(() => '') : '',
      unstaged.some((f) => f.code !== '?') ? this.g.raw(['diff', '--numstat', '-z']).catch(() => '') : ''
    ])
    const apply = (files: FileChange[], counts: Map<string, [number, number]>) => {
      for (const f of files) {
        const c = counts.get(f.path)
        if (c) [f.add, f.del] = c
      }
    }
    apply(staged, parseNumstat(cached))
    apply(unstaged, parseNumstat(work))
    // new files are not in the diff: count their lines (small text files only)
    const fresh = unstaged.filter((f) => f.code === '?').slice(0, 200)
    await Promise.all(
      fresh.map(async (f) => {
        try {
          const full = join(this.info.path, f.path)
          if ((await stat(full)).size > 1_000_000) return
          const text = await readFile(full, 'utf8')
          if (text.includes('\0')) return
          f.add = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
          f.del = 0
        } catch {
          // unreadable: no counts
        }
      })
    )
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
    const out = await this.g.raw([
      'log',
      `--format=${LOG_FORMAT}`,
      '--date-order',
      `-n${limit}`,
      flag,
      query,
      '--branches',
      '--remotes',
      '--tags',
      'HEAD'
    ])
    return parseLog(out)
  }

  async refs(): Promise<RefsInfo> {
    const [branchOut, tagOut, remoteOut, stashOut] = await Promise.all([
      this.g.raw([
        'for-each-ref',
        '--format=%(HEAD)%1f%(refname)%1f%(objectname:short)%1f%(upstream:track,nobracket)%1f%(committerdate:unix)%1f%(upstream)',
        'refs/heads',
        'refs/remotes'
      ]),
      this.g.raw(['tag', '--sort=-creatordate']),
      this.g.raw(['remote']),
      this.g.raw(['stash', 'list', `--format=%gd${'%x1f'}%H${'%x1f'}%gs${'%x1f'}%ct`])
    ])
    const branches: BranchInfo[] = branchOut
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [head, ref, commit, track = '', date = '', upstream = ''] = l.split(US)
        const remote = ref.startsWith('refs/remotes/')
        return {
          name: ref.replace(/^refs\/(heads|remotes)\//, ''),
          current: head === '*',
          remote,
          commit,
          ...(upstream ? parseTrack(track) : {}),
          ...(Number(date) ? { date: Number(date) } : {})
        }
      })
      .filter((b) => !(b.remote && b.name.endsWith('/HEAD')))
    const stashes: StashInfo[] = stashOut
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [ref, hash, message, date] = l.split(US)
        return { index: Number(/\{(\d+)\}/.exec(ref)?.[1] ?? 0), hash, message, ...(Number(date) ? { date: Number(date) } : {}) }
      })
    return {
      branches,
      tags: tagOut.split('\n').filter(Boolean),
      remotes: remoteOut.split('\n').filter(Boolean),
      stashes
    }
  }

  /** `opts = true` shows the whole file as context; `DiffOptions` controls context lines and `-w`. */
  async diff(src: DiffSource, opts?: boolean | DiffOptions): Promise<string> {
    const extra: string[] = []
    if (opts === true) {
      extra.push('-U1000000')
    } else if (opts && typeof opts === 'object') {
      if (opts.context !== undefined && Number.isFinite(opts.context) && opts.context >= 0) {
        extra.push(`-U${Math.min(1000000, Math.floor(opts.context))}`)
      }
      if (opts.ignoreWhitespace) extra.push('-w')
    }
    if (src.kind === 'range') return this.g.raw(['diff', '--find-renames', ...extra, src.from, src.to, '--', src.path])
    if (src.kind === 'commit') {
      const parents = (await this.g.raw(['rev-list', '--parents', '-n1', src.hash])).trim().split(' ').slice(1)
      if (parents.length === 0) {
        return this.g.raw(['show', '--format=', '--find-renames', ...extra, src.hash, '--', src.path])
      }
      return this.g.raw(['diff', '--find-renames', ...extra, parents[0], src.hash, '--', src.path])
    }
    if (src.kind === 'stash') {
      const ref = `stash@{${src.index}}`
      const tracked = await this.g.raw(['diff', '--find-renames', ...extra, `${ref}^1`, ref, '--', src.path]).catch(() => '')
      if (tracked.trim()) return tracked
      // Untracked files saved in the stash live in the 3rd parent commit (stash@{i}^3)
      const hasUntracked = await this.g.raw(['rev-parse', '--verify', '-q', `${ref}^3`]).then(
        () => true,
        () => false
      )
      if (hasUntracked) {
        return this.g.raw(['diff', ...extra, '4b825dc642cb6eb9a060e54bf8d69288fbee4904', `${ref}^3`, '--', src.path]).catch(() => '')
      }
      return ''
    }
    if (src.kind === 'compare') {
      const args = src.threeDot
        ? ['diff', '--find-renames', ...extra, `${src.from}...${src.to}`, '--', src.path]
        : ['diff', '--find-renames', ...extra, src.from, src.to, '--', src.path]
      return this.g.raw(args)
    }
    if (src.untracked) return this.untrackedDiff(src.path)
    const args = ['diff', '--find-renames', ...extra]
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

  /** ff: fast-forward only; rebase / merge: bring diverged branches together (local changes are stashed meanwhile). */
  async pull(o: RemoteOpts = {}, mode: PullMode = 'ff'): Promise<void> {
    const args =
      mode === 'rebase'
        ? ['pull', '--rebase', '--autostash']
        : mode === 'merge'
          ? ['pull', '--no-rebase', '--no-edit', '--autostash']
          : ['pull', '--ff-only']
    await remoteGit(this.info.path, o).raw(args)
  }

  /** The remote a new branch is pushed to: origin, else the first one. */
  async defaultRemote(): Promise<string> {
    const remotes = (await this.g.raw(['remote'])).split('\n').filter(Boolean)
    if (remotes.length === 0) throw new Error(tr('Kein Remote konfiguriert.'))
    return remotes.includes('origin') ? 'origin' : remotes[0]
  }

  /**
   * force: overwrite the remote branch, but only if it is still where we last saw it
   * (--force-with-lease), so nobody else's commits get lost.
   */
  async push(o: RemoteOpts = {}, force = false): Promise<void> {
    const g = remoteGit(this.info.path, o)
    const s = await this.g.status()
    const lease = force ? ['--force-with-lease', '--force-if-includes'] : []
    if (!s.tracking && s.current) {
      await g.raw(['push', ...lease, '-u', await this.defaultRemote(), s.current])
      return
    }
    await g.raw(['push', ...lease])
  }

  /** Pushes one tag, or all tags when name is null. */
  async pushTags(name: string | null, o: RemoteOpts = {}): Promise<void> {
    const remote = await this.defaultRemote()
    await remoteGit(this.info.path, o).raw(name ? ['push', remote, `refs/tags/${name}`] : ['push', remote, '--tags'])
  }

  async deleteRemoteTag(name: string, o: RemoteOpts = {}): Promise<void> {
    await remoteGit(this.info.path, o).raw(['push', await this.defaultRemote(), '--delete', `refs/tags/${name}`])
  }

  /** Deletes a branch on its remote ("origin/feature" → origin, feature). */
  async deleteRemoteBranch(name: string, o: RemoteOpts = {}): Promise<void> {
    const remotes = (await this.g.raw(['remote'])).split('\n').filter(Boolean)
    const remote = remotes.filter((r) => name.startsWith(r + '/')).sort((a, b) => b.length - a.length)[0]
    if (!remote) throw new Error(tr('Kein Remote für „{name}“ gefunden.', { name }))
    await remoteGit(this.info.path, o).raw(['push', remote, '--delete', name.slice(remote.length + 1)])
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
    const hasUntracked = await this.g.raw(['rev-parse', '--verify', '-q', `${ref}^3`]).then(
      () => true,
      () => false
    )
    if (hasUntracked) {
      const untrackedOut = await this.g
        .raw(['diff-tree', '--no-commit-id', '-r', '--name-status', '-z', '4b825dc642cb6eb9a060e54bf8d69288fbee4904', `${ref}^3`])
        .catch(() => '')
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
      this.g.raw(['rev-parse', '--verify', '-q', 'HEAD']).then(
        (x) => x.trim() || null,
        () => null
      ),
      this.g.raw(['symbolic-ref', '--short', '-q', 'HEAD']).then(
        (x) => x.trim() || null,
        () => null
      )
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
        lost: false
      })
    }
    if (entries.length === 0) return { entries, deleted: [] }

    const uniq = [...new Set(entries.map((e) => e.hash))]
    const unreachable = new Set((await this.g.raw(['rev-list', ...uniq, '--not', '--all']).catch(() => '')).split('\n').filter(Boolean))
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
    const has = (p: string) =>
      access(join(this.gitDir, p)).then(
        () => true,
        () => false
      )
    if ((await has('rebase-merge')) || (await has('rebase-apply'))) return 'rebase'
    if (await has('MERGE_HEAD')) return 'merge'
    if (await has('CHERRY_PICK_HEAD')) return 'cherry-pick'
    if (await has('REVERT_HEAD')) return 'revert'
    return null
  }

  async abortOperation(): Promise<void> {
    const op = await this.operation()
    if (!op) throw new Error(tr('Es läuft kein Merge, Rebase oder Cherry-Pick.'))
    await this.g.raw([op, '--abort'])
    await this.clearMergeNotes()
  }

  /**
   * Continues the operation. `message` replaces the commit message git prepared
   * (merge, cherry-pick, revert); without it the prepared one is used. No editor opens.
   */
  async continueOperation(message?: string): Promise<void> {
    const op = await this.operation()
    if (!op) throw new Error(tr('Es läuft kein Merge, Rebase oder Cherry-Pick.'))
    if (message?.trim() && op !== 'rebase') await writeFile(join(this.gitDir, 'MERGE_MSG'), message.replace(/\s*$/, '\n'))
    const g = simpleGit({ baseDir: this.info.path, trimmed: false, unsafe: { allowUnsafeEditor: true } })
    await g.raw(['-c', 'core.editor=true', op, '--continue'])
    await this.clearMergeNotes()
  }

  // How each conflicted file was resolved, for the merge commit message. Kept in the git
  // directory together with the commit they belong to, so notes of an operation finished
  // outside Gitwerk are not carried over.
  private get notesFile() {
    return join(this.gitDir, 'gitwerk-merge-notes.json')
  }
  private async readMergeNotes(): Promise<Record<string, string>> {
    const head = await this.theirsHash()
    const raw = await readFile(this.notesFile, 'utf8').catch(() => '')
    try {
      const j = JSON.parse(raw) as { head?: unknown; notes?: unknown }
      if (head && j.head === head && j.notes && typeof j.notes === 'object') return j.notes as Record<string, string>
    } catch {
      /* none or broken */
    }
    return {}
  }
  async addMergeNote(path: string, note: string | null): Promise<void> {
    const head = await this.theirsHash()
    if (!head) return
    const notes = await this.readMergeNotes()
    if (note === null) delete notes[path]
    else notes[path] = note
    await writeFile(this.notesFile, JSON.stringify({ head, notes }))
  }
  private async clearMergeNotes(): Promise<void> {
    await rm(this.notesFile, { force: true })
  }
  private async theirsHash(): Promise<string | null> {
    const ref = await this.theirsRef()
    return ref ? (await this.g.raw(['rev-parse', ref])).trim() || null : null
  }

  /**
   * The commit message for finishing a merge, cherry-pick or revert: what git prepared,
   * plus how each conflict was resolved. Null during a rebase (each commit keeps its message).
   */
  async mergeMessage(): Promise<string | null> {
    const op = await this.operation()
    if (!op || op === 'rebase') return null
    const prepared = await readFile(join(this.gitDir, 'MERGE_MSG'), 'utf8').catch(() => '')
    return messageWithNotes(prepared, await this.readMergeNotes(), tr('Konflikte gelöst:'))
  }

  /** Puts the conflict markers back into a file (discards its resolution). */
  async restoreConflict(path: string): Promise<void> {
    // a resolution git rerere replayed would come back with the next identical conflict
    await this.g.raw(['rerere', 'forget', '--', path]).catch(() => '')
    await this.g.raw(['checkout', '-m', '--', path])
    await this.addMergeNote(path, null)
  }

  /** One line about each side of a conflict: ours = HEAD, theirs = the commit being merged/picked/replayed. */
  async sideSummary(side: 'ours' | 'theirs'): Promise<string> {
    const refs = side === 'ours' ? ['HEAD'] : ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD']
    for (const ref of refs) {
      const line = await this.g.raw(['log', '-1', '--format=%h %s', ref]).then(
        (x) => x.trim(),
        () => ''
      )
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
    await this.addMergeNote(path, side === 'ours' ? tr('ganz unsere Version') : tr('ganz deren Version'))
  }

  private safePath(path: string): string {
    const full = resolve(this.info.path, path)
    if (!full.startsWith(this.info.path + sep)) throw new Error(tr('Ungültiger Pfad: {path}', { path }))
    return full
  }

  async readWorkFile(path: string): Promise<string> {
    return readFile(this.safePath(path), 'utf8')
  }

  /** Writes the resolved content and marks the file as resolved. */
  async saveResolved(path: string, content: string, note?: string): Promise<void> {
    await writeFile(this.safePath(path), content)
    await this.g.raw(['add', '--', path])
    await this.addMergeNote(path, note?.trim() || tr('von Hand'))
  }

  // ---- input for AI commit messages ------------------------------------------

  /** What the next commit would contain: staged changes, plus the last commit when amending. */
  async commitPreview(amend: boolean): Promise<{ stat: string; diff: string }> {
    let base: string[] = ['--cached']
    if (amend) {
      const parent = await this.g.raw(['rev-parse', '--verify', '-q', 'HEAD~1']).then(
        (x) => x.trim(),
        () => ''
      )
      base = parent ? ['--cached', parent] : ['--cached', '--root']
    }
    if (!(await this.hasHead())) base = ['--cached', '--root']
    const [stat, diff] = await Promise.all([
      this.g.raw(['diff', ...base, '--stat', '--find-renames']),
      this.g.raw(['diff', ...base, '--find-renames', '--no-color', '--no-ext-diff'])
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
    return this.g.raw(['rev-parse', '--verify', '-q', `${hash}^`]).then(
      (x) => x.trim() || null,
      () => null
    )
  }

  /** Commits from `from` (inclusive) up to HEAD, oldest first. */
  async rebasePlan(from: string): Promise<Commit[]> {
    const { branch } = await this.snap()
    if (!branch) throw new Error(tr('Interaktiver Rebase braucht einen ausgecheckten Branch.'))
    try {
      await this.g.raw(['merge-base', '--is-ancestor', from, 'HEAD'])
    } catch {
      throw new Error(tr('Der Commit liegt nicht im aktuellen Branch „{branch}“.', { branch }))
    }
    const parent = await this.parentOf(from)
    const range = parent ? [`${parent}..HEAD`] : ['HEAD']
    if ((await this.g.raw(['rev-list', '--merges', ...range])).trim())
      throw new Error(tr('Im Bereich liegen Merge-Commits – die kann der interaktive Rebase hier nicht umsortieren.'))
    return parseLog(await this.g.raw(['log', '--reverse', `--format=${LOG_FORMAT}`, ...range]))
  }

  /** Rewrites the commits from `from` to HEAD as `steps` says (order, pick/reword/squash/fixup/drop). */
  async interactiveRebase(from: string, steps: RebaseStep[]): Promise<void> {
    if (await this.operation()) throw new Error(tr('Erst den laufenden Merge/Rebase abschließen oder abbrechen.'))
    const plan = await this.rebasePlan(from)
    const want = new Set(plan.map((c) => c.hash))
    if (steps.length !== want.size || !steps.every((s) => want.delete(s.hash)))
      throw new Error(tr('Die Commit-Liste passt nicht mehr zum Branch – bitte neu öffnen.'))
    const kept = steps.filter((s) => s.action !== 'drop')
    if (kept[0] && (kept[0].action === 'squash' || kept[0].action === 'fixup'))
      throw new Error(tr('Der erste Commit kann nicht mit einem vorherigen zusammengefasst werden.'))

    // The todo and reword messages live in .git so a rebase that stops on conflicts can go on later.
    const dir = join(this.gitDir, 'gitwerk-rebase')
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
    const todo: string[] = []
    for (const [i, s] of steps.entries()) {
      if (!['pick', 'reword', 'squash', 'fixup', 'drop'].includes(s.action))
        throw new Error(tr('Ungültige Aktion: {action}', { action: s.action }))
      if (s.action === 'reword') {
        const msg = String(s.message ?? '').trim()
        if (!msg) throw new Error(tr('Leere Commit-Nachricht beim Umbenennen.'))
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
      unsafe: { allowUnsafeEditor: true }
    }).env({
      ...env,
      GIT_SEQUENCE_EDITOR: `cp ${shq(todoFile)}`,
      // squash keeps the combined message git prepares
      GIT_EDITOR: 'true'
    })
    await g.raw(['rebase', '-i', '--keep-empty', '--autostash', ...(parent ? [parent] : ['--root'])])
    await rm(dir, { recursive: true, force: true })
  }

  // ---- worktrees and submodules ------------------------------------------------

  async worktrees(): Promise<Worktree[]> {
    const out = await this.g.raw(['worktree', 'list', '--porcelain'])
    const list: Worktree[] = []
    for (const block of out.split('\n\n')) {
      const fields = new Map(
        block
          .split('\n')
          .filter(Boolean)
          .map((l) => {
            const i = l.indexOf(' ')
            return i === -1 ? [l, ''] : [l.slice(0, i), l.slice(i + 1)]
          })
      )
      const path = fields.get('worktree')
      if (!path || fields.has('bare')) continue
      list.push({
        path,
        branch: fields.get('branch')?.replace(/^refs\/heads\//, '') ?? null,
        head: fields.get('HEAD') ?? '',
        current: resolve(path) === resolve(this.info.path),
        locked: fields.has('locked')
      })
    }
    return list
  }

  async addWorktree(path: string, branch: string, create: boolean): Promise<void> {
    await this.g.raw(create ? ['worktree', 'add', '-b', branch, path] : ['worktree', 'add', path, branch])
  }

  async removeWorktree(path: string): Promise<void> {
    if (!(await this.worktrees()).some((w) => w.path === path && !w.current)) throw new Error(tr('Kein anderer Worktree: {path}', { path }))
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
    return this.g.raw(['remote', 'get-url', name]).then(
      (x) => x.trim() || null,
      () => null
    )
  }

  /** Whether a remote-tracking branch contains the commit (so it is on the remote). */
  async onRemote(sha: string): Promise<boolean> {
    return this.g.raw(['branch', '-r', '--contains', sha]).then(
      (x) => x.trim() !== '',
      () => false
    )
  }

  /** origin's default branch (origin/main), else a local main/master. */
  async defaultBranch(): Promise<string | null> {
    const head = await this.g.raw(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']).then(
      (x) => x.trim(),
      () => ''
    )
    if (head) return head
    for (const b of ['main', 'master', 'origin/main', 'origin/master']) {
      if (
        await this.g.raw(['rev-parse', '--verify', '-q', b]).then(
          () => true,
          () => false
        )
      )
        return b
    }
    return null
  }

  // ---- conflict preview -------------------------------------------------------
  //
  // `git merge-tree --write-tree` (Git >= 2.38) merges in memory: it writes only objects,
  // never touches the index, the working tree or any ref. Exit code 0 = clean, 1 = conflicts,
  // and --name-only lists the conflicting paths after the tree id.
  //
  // - merge:       merge-tree <target> <source>
  // - cherry-pick: merge-tree --merge-base <commit>^ <target> <commit>   (merge commits: parent 1)
  // - rebase:      every commit `git rebase` would replay (`git rev-list --cherry-pick --right-only
  //                --no-merges onto...branch`, oldest first) is cherry-picked in memory onto the tree
  //                of the previous step, starting at `onto`. The first conflicting commit is
  //                reported with its files, because a real rebase stops there too.
  //                With more than REBASE_PREVIEW_LIMIT commits, or without --merge-base (Git < 2.40),
  //                it falls back to merging the tip into `onto` over their merge base: that can show
  //                conflicts which later commits resolve again, so it is flagged as approximate.

  private static mergeTreeOk: Promise<{ ok: boolean; mergeBase: boolean }> | null = null

  /** Does this Git have `merge-tree --write-tree` (2.38) and `--merge-base` (2.40)? */
  private static mergeTreeSupport(): Promise<{ ok: boolean; mergeBase: boolean }> {
    Repo.mergeTreeOk ??= new Promise((done) =>
      execFile('git', ['version'], (err, out) => {
        const m = /(\d+)\.(\d+)/.exec(String(out))
        const v = m && !err ? Number(m[1]) * 1000 + Number(m[2]) : 0
        done({ ok: v >= 2038, mergeBase: v >= 2040 })
      })
    )
    return Repo.mergeTreeOk
  }

  /** Runs merge-tree; returns the result tree and the conflicting files. Throws on real errors (exit > 1). */
  private mergeTree(args: string[]): Promise<{ tree: string; files: string[] }> {
    return new Promise((done, fail) =>
      execFile(
        'git',
        ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ...args],
        { cwd: this.info.path, maxBuffer: 64 * 1024 * 1024 },
        (err, out, stderr) => {
          const code = err ? (err as { code?: number }).code : 0
          if (err && code !== 1) return fail(new Error(String(stderr).trim() || err.message))
          // -z: "<tree>\0<path>\0<path>\0" – then an empty field before the (suppressed) messages
          const fields = String(out).split('\0')
          const end = fields.indexOf('', 1)
          const files = [...new Set(fields.slice(1, end < 0 ? undefined : end))]
          done({ tree: fields[0].trim(), files: code === 1 ? files : [] })
        }
      )
    )
  }

  static readonly REBASE_PREVIEW_LIMIT = 200

  /**
   * Which files would conflict? Nothing in the repository changes. null if Git is too old.
   * merge: `source` into `target`; rebase: `target` onto `source`; cherry-pick: commit `source`
   * onto `target`. `target` defaults to HEAD, so `source` is always the thing the user picked.
   */
  async conflictPreview(op: ConflictPreviewOp, source: string, target = 'HEAD'): Promise<ConflictPreview | null> {
    const sup = await Repo.mergeTreeSupport()
    if (!sup.ok) return null
    if (op === 'merge') {
      const { files } = await this.mergeTree([target, source])
      return { files }
    }
    if (op === 'cherry-pick') {
      if (!sup.mergeBase) return null
      const parent = await this.parentOf(source)
      if (!parent) return null // root commit
      const { files } = await this.mergeTree(['--merge-base', parent, target, source])
      return { files }
    }
    // rebase: `target` (the branch that moves) is replayed onto `source`
    const onto = source
    const branch = target
    const list = (await this.g.raw(['rev-list', '--reverse', '--no-merges', '--cherry-pick', '--right-only', `${onto}...${branch}`]))
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean)
    if (!list.length) return { files: [], commits: 0 }
    if (!sup.mergeBase || list.length > Repo.REBASE_PREVIEW_LIMIT) {
      const { files } = await this.mergeTree([onto, branch])
      return { files, commits: list.length, approximate: true }
    }
    let base = (await this.g.raw(['rev-parse', `${onto}^{tree}`])).trim()
    for (const hash of list) {
      const parent = await this.parentOf(hash)
      const r = parent
        ? await this.mergeTree(['--merge-base', parent, base, hash])
        : await this.mergeTree(['--allow-unrelated-histories', base, hash])
      if (r.files.length) {
        const subject = (await this.g.raw(['log', '-1', '--format=%s', hash])).trim()
        return { files: r.files, commits: list.length, stoppedAt: { hash, subject } }
      }
      base = r.tree
    }
    return { files: [], commits: list.length }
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
      from ? this.g.raw(['diff', '--no-color', '--no-ext-diff', from, to]) : Promise.resolve('')
    ])
    return { log, stat, diff }
  }

  // ---- what's new since the last look ----------------------------------------------

  /** Full commit ids of all local and remote branches. */
  async branchTips(): Promise<BranchTips> {
    const out = await this.g.raw(['for-each-ref', '--format=%(refname)%1f%(objectname)', 'refs/heads', 'refs/remotes'])
    const tips: BranchTips = { local: {}, remote: {} }
    for (const l of out.split('\n')) {
      const [ref, sha] = l.split(US)
      if (!ref || !sha) continue
      if (ref.startsWith('refs/heads/')) tips.local[ref.slice(11)] = sha
      else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) tips.remote[ref.slice(13)] = sha
    }
    return tips
  }

  /** Commits reachable from `tip` but from none of `exclude` (newest first, no merges). */
  async newCommits(tip: string, exclude: string[], limit = 200): Promise<Omit<NewCommit, 'branch'>[]> {
    const run = (ex: string[]) => this.g.raw(['log', `--format=${LOG_FORMAT}`, '--no-merges', `-n${limit}`, tip, '--not', ...ex, '--'])
    let out: string
    try {
      out = await run(exclude)
    } catch {
      // an old tip may be gone (garbage collected): leave out the ones git no longer has
      const known = await this.existingCommits(exclude)
      out = await run(known).catch(() => '')
    }
    return parseLog(out).map(({ hash, author, email, date, subject }) => ({ hash, author, email, date, subject }))
  }

  private async existingCommits(shas: string[]): Promise<string[]> {
    const ok = await Promise.all(
      shas.map((s) =>
        this.g.raw(['cat-file', '-e', `${s}^{commit}`]).then(
          () => true,
          () => false
        )
      )
    )
    return shas.filter((_, i) => ok[i])
  }

  /** Messages (with authors) of the commits reachable from `include` but not from `exclude`, for a summary. */
  async newLogText(include: string[], exclude: string[]): Promise<string> {
    if (!include.length) return ''
    const known = await this.existingCommits(exclude)
    return this.g
      .raw(['log', '--no-merges', '-n300', '--format=- %h %s (%an)%n%w(0,2,2)%b', ...include, '--not', ...known, '--'])
      .catch(() => '')
  }

  // ---- splitting the working tree into commits ----------------------------------

  /** All uncommitted changes as one diff against HEAD (no rename detection) plus the untracked files. */
  async workingChanges(): Promise<{ diff: string; untracked: string[] }> {
    if (!(await this.hasHead())) throw new Error(tr('Das Repository hat noch keinen Commit.'))
    const [diff, untracked] = await Promise.all([
      this.g.raw(['diff', 'HEAD', '--no-renames', '--no-color', '--no-ext-diff']),
      this.g.raw(['ls-files', '--others', '--exclude-standard', '-z'])
    ])
    return { diff, untracked: untracked.split('\0').filter(Boolean) }
  }

  /** Index back to HEAD; the working tree is kept. */
  async unstageAll(): Promise<void> {
    await this.g.raw(['reset', '-q'])
  }

  // ---- .gitignore --------------------------------------------------------------

  /** Appends a pattern to the .gitignore at the top of the repository (once). */
  async ignore(pattern: string): Promise<void> {
    const p = pattern.trim()
    if (!p || /[\n\r]/.test(p)) throw new Error(tr('Ungültiges Muster.'))
    const file = join(this.info.path, '.gitignore')
    const old = await readFile(file, 'utf8').catch(() => '')
    if (old.split(/\r?\n/).some((l) => l.trim() === p)) return
    await writeFile(file, old + (old && !old.endsWith('\n') ? '\n' : '') + p + '\n')
  }

  // ---- bisect -------------------------------------------------------------------

  private async exists(p: string): Promise<boolean> {
    return access(join(this.gitDir, p)).then(
      () => true,
      () => false
    )
  }

  /** Where a running bisect stands; null when none runs. */
  async bisect(): Promise<BisectInfo | null> {
    if (!(await this.exists('BISECT_START'))) return null
    const refs = await this.g.raw(['for-each-ref', '--format=%(objectname)%1f%(refname)', 'refs/bisect'])
    let bad: string | null = null
    const good: string[] = []
    const skipped: string[] = []
    for (const l of refs.split('\n').filter(Boolean)) {
      const [sha, ref] = l.split(US)
      if (ref === 'refs/bisect/bad') bad = sha
      else if (ref.startsWith('refs/bisect/good')) good.push(sha)
      else if (ref.startsWith('refs/bisect/skip')) skipped.push(sha)
    }
    let candidates: string[] = []
    if (bad && good.length) {
      candidates = (await this.g.raw(['rev-list', bad, '--not', ...good])).split('\n').filter(Boolean)
    }
    const skip = new Set(skipped)
    const open = candidates.filter((c) => !skip.has(c))
    const found = bad && good.length && open.length === 1 && open[0] === bad ? bad : null
    const steps = open.length > 1 ? Math.ceil(Math.log2(open.length)) : 0
    return { bad, good, skipped, candidates, found, steps, current: (await this.snap()).head }
  }

  /** Starts a bisect: `bad` has the problem, `good` (optional) does not. */
  async bisectStart(bad: string, good?: string): Promise<void> {
    if (await this.operation()) throw new Error(tr('Erst den laufenden Merge/Rebase abschließen oder abbrechen.'))
    if (await this.bisect()) throw new Error(tr('Es läuft bereits ein Bisect.'))
    await this.g.raw(good ? ['bisect', 'start', bad, good] : ['bisect', 'start', bad])
  }

  /** Marks a commit (default: the checked-out one); git then checks out the next one to test. */
  async bisectMark(what: 'good' | 'bad' | 'skip', hash?: string): Promise<void> {
    if (!(await this.bisect())) throw new Error(tr('Es läuft kein Bisect.'))
    await this.g.raw(hash ? ['bisect', what, hash] : ['bisect', what])
  }

  async bisectReset(): Promise<void> {
    await this.g.raw(['bisect', 'reset'])
  }

  // ---- pickaxe search ---------------------------------------------------------------

  /** Commits that added or removed `term` (-S) or changed lines matching a regex (-G). */
  async pickaxe(term: string, mode: PickaxeMode, all: boolean, limit = 500): Promise<Commit[]> {
    if (!term) return []
    if (!(await this.hasHead())) return []
    const args = ['log', `--format=${LOG_FORMAT}`, '--date-order', `-n${limit}`, mode === 'regex' ? `-G${term}` : `-S${term}`]
    if (mode === 'regex') args.push('--extended-regexp')
    args.push(...(all ? ['--branches', '--remotes', '--tags', 'HEAD'] : ['HEAD']))
    return parseLog(await this.g.raw(args))
  }

  // ---- images ------------------------------------------------------------------------

  /** Both versions of an image file as base64 (null where the file does not exist). */
  async imagePair(src: DiffSource): Promise<ImagePair> {
    const MAX = 25_000_000
    const tooLarge = new Error(tr('Das Bild ist zu groß für die Vorschau.'))
    const blob = async (spec: string): Promise<Buffer | null> => {
      const size = await this.g.raw(['cat-file', '-s', spec]).then(
        (x) => Number(x.trim()),
        () => null
      )
      if (size === null) return null // not in this version
      if (size > MAX) throw tooLarge
      return this.g.showBuffer([spec]).catch(() => null)
    }
    const work = async (path: string): Promise<Buffer | null> => {
      const full = this.safePath(path)
      const st = await stat(full).catch(() => null)
      if (!st || !st.isFile()) return null
      if (st.size > MAX) throw tooLarge
      return readFile(full)
    }
    let before: Buffer | null = null
    let after: Buffer | null = null
    if (src.kind === 'commit') {
      const d = await this.commitDetails(src.hash)
      const f = d.files.find((x) => x.path === src.path)
      const oldPath = f?.from ?? src.path
      before = d.parents[0] && f?.code !== 'A' ? await blob(`${d.parents[0]}:${oldPath}`) : null
      after = f?.code === 'D' ? null : await blob(`${src.hash}:${src.path}`)
    } else if (src.kind === 'range' || src.kind === 'compare') {
      before = await blob(`${src.from}:${src.path}`)
      after = await blob(`${src.to}:${src.path}`)
    } else if (src.kind === 'stash') {
      const ref = `stash@{${src.index}}`
      before = await blob(`${ref}^1:${src.path}`)
      after = (await blob(`${ref}:${src.path}`)) ?? (await blob(`${ref}^3:${src.path}`))
    } else if (src.untracked) {
      after = await work(src.path)
    } else if (src.staged) {
      before = (await this.hasHead()) ? await blob(`HEAD:${src.path}`) : null
      after = await blob(`:${src.path}`)
    } else {
      before = await blob(`:${src.path}`)
      after = await work(src.path)
    }
    const enc = (b: Buffer | null) => (b ? { base64: b.toString('base64'), size: b.length } : null)
    return { before: enc(before), after: enc(after) }
  }

  // ---- signatures ------------------------------------------------------------------

  /** Signature check per commit: G good, U good but unknown key, B bad, N none, … (see git log %G?). */
  async signatures(hashes: string[]): Promise<Record<string, string>> {
    if (hashes.length === 0) return {}
    const out = await this.g.raw(['log', '--no-walk=unsorted', '--format=%H%x1f%G?%x1f%GS', ...hashes])
    const map: Record<string, string> = {}
    for (const l of out.split('\n').filter(Boolean)) {
      const [h, s] = l.split(US)
      map[h] = s
    }
    return map
  }

  async signer(hash: string): Promise<{ status: string; signer: string; key: string }> {
    const out = await this.g.raw(['log', '-1', '--format=%G?%x1f%GS%x1f%GK', hash])
    const [status, signer, key] = out.trim().split(US)
    return { status: status ?? 'N', signer: signer ?? '', key: key ?? '' }
  }

  // ---- multiple commits ------------------------------------------------------------

  /** Cherry-picks several commits in the given order (oldest first). */
  async cherryPickMany(hashes: string[]): Promise<void> {
    for (const h of hashes)
      if (await this.isMerge(h)) throw new Error(tr('Merge-Commits lassen sich nicht zusammen mit anderen übernehmen.'))
    await this.g.raw(['cherry-pick', '--allow-empty', ...hashes])
  }

  /** Reverts several commits, newest first. */
  async revertMany(hashes: string[]): Promise<void> {
    for (const h of hashes)
      if (await this.isMerge(h)) throw new Error(tr('Merge-Commits lassen sich nicht zusammen mit anderen revertieren.'))
    await this.g.raw(['revert', '--no-edit', ...hashes])
  }

  /** Files changed between two commits. */
  async rangeFiles(from: string, to: string): Promise<FileChange[]> {
    return parseNameStatusZ(await this.g.raw(['diff', '--name-status', '-z', '--find-renames', from, to]))
  }

  /** Commits of a list in history order, oldest first. */
  async sortCommits(hashes: string[]): Promise<string[]> {
    const out = await this.g
      .raw(['rev-list', '--no-walk=sorted', '--topo-order', '--reverse', ...hashes])
      .catch(async () => this.g.raw(['log', '--no-walk', '--format=%H', ...hashes]))
    return out.split('\n').filter(Boolean)
  }

  /** Diff of the commits not yet on the upstream, for a review before pushing. */
  async unpushed(): Promise<{ from: string; to: string; log: string; stat: string; diff: string } | null> {
    const up = await this.g.raw(['rev-parse', '--verify', '-q', '@{upstream}']).then(
      (x) => x.trim(),
      () => ''
    )
    const head = (await this.snap()).head
    if (!head) return null
    let from = up ? await this.mergeBase(up, 'HEAD').catch(() => up) : ''
    if (!from) {
      const def = await this.defaultBranch()
      if (!def) return null
      from = await this.mergeBase(def, 'HEAD').catch(() => '')
      if (!from) return null
    }
    if (from === head) return null
    const t = await this.rangeText(from, head)
    return { from, to: head, ...t }
  }

  /** Text around a line of a file at a revision (working tree when rev is omitted). */
  async fileText(path: string, rev?: string): Promise<string> {
    return rev ? this.g.raw(['show', `${rev}:${path}`]) : this.readWorkFile(path)
  }

  async commitText(hash: string, path?: string): Promise<{ message: string; stat: string; diff: string }> {
    const [message, stat, diff] = await Promise.all([
      this.g.raw(['log', '-1', '--format=%h %an, %ad%n%n%B', '--date=short', hash]),
      this.g.raw(['show', '--stat', '--format=', hash]),
      this.g.raw(['show', '--format=', '--no-color', '--no-ext-diff', '-m', '--first-parent', hash, ...(path ? ['--', path] : [])])
    ])
    return { message, stat, diff }
  }

  // ---- git lfs -------------------------------------------------------------------------

  async lfs(): Promise<LfsInfo | null> {
    const attrs = await readFile(join(this.info.path, '.gitattributes'), 'utf8').catch(() => '')
    const patterns = attrs
      .split(/\r?\n/)
      .filter((l) => /\bfilter=lfs\b/.test(l) && !l.trim().startsWith('#'))
      .map((l) => l.trim().split(/\s+/)[0])
    const installed = await this.g.raw(['lfs', 'version']).then(
      () => true,
      () => false
    )
    if (!patterns.length && !installed) return null
    let files = 0
    if (installed && patterns.length)
      files = (await this.g.raw(['lfs', 'ls-files', '-n']).catch(() => '')).split('\n').filter(Boolean).length
    return { installed, patterns, files }
  }

  async lfsTrack(pattern: string): Promise<void> {
    await this.g.raw(['lfs', 'track', pattern])
  }

  async lfsPull(o: RemoteOpts = {}): Promise<void> {
    await remoteGit(this.info.path, o).raw(['lfs', 'pull'])
  }

  /** Path of the repository's root folder joined with a relative path, checked to stay inside. */
  fullPath(path?: string): string {
    return path ? this.safePath(path) : this.info.path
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
    const out = lines.filter((l, i) => i > minus || !l.startsWith('new file')).map((l) => (l === '--- /dev/null' ? `--- a/${path}` : l))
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

  // ---- compare two refs/commits ---------------------------------------------

  async compare(from: string, to: string, threeDot = false): Promise<CompareResult> {
    const diffArgs = threeDot
      ? ['diff', '--name-status', '-z', '--find-renames', `${from}...${to}`]
      : ['diff', '--name-status', '-z', '--find-renames', from, to]
    const [nameStatus, logOut] = await Promise.all([
      this.g.raw(diffArgs),
      this.g.raw(['log', `--format=${LOG_FORMAT}`, '--date-order', '-n500', `${from}..${to}`]).catch(() => '')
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
    return this.g.raw(['config', '--get', key]).then(
      (x) => x.trim(),
      () => ''
    )
  }

  async repoConfig(): Promise<RepoConfig> {
    const [userName, userEmail, gpgSignStr, signingKey, gpgFormat, convention, templatePath] = await Promise.all([
      this.getConfig('user.name'),
      this.getConfig('user.email'),
      this.getConfig('commit.gpgsign'),
      this.getConfig('user.signingkey'),
      this.getConfig('gpg.format'),
      this.commitConvention(),
      this.getConfig('commit.template')
    ])
    return {
      userName,
      userEmail,
      gpgSign: gpgSignStr === 'true',
      signingKey,
      gpgFormat: gpgFormat || 'openpgp',
      convention,
      templatePath
    }
  }

  // ---- commit convention ----------------------------------------------------
  // Stored in the repository's own config so it stays with the repository:
  //   gitwerk.commitConvention = none | conventional | regex
  //   gitwerk.commitTypes      = feat,fix,…   (conventional)
  //   gitwerk.commitPattern    = <regex>      (regex)
  //   gitwerk.commitHelp       = <text>       (regex)

  async commitConvention(): Promise<CommitConvention> {
    const [kind, types, pattern, help] = await Promise.all([
      this.getConfig('gitwerk.commitConvention'),
      this.getConfig('gitwerk.commitTypes'),
      // spaces at the ends can matter in a pattern
      this.g.raw(['config', '--get', 'gitwerk.commitPattern']).then(
        (x) => x.replace(/\r?\n$/, ''),
        () => ''
      ),
      this.getConfig('gitwerk.commitHelp')
    ])
    const k: ConventionKind = kind === 'conventional' || kind === 'regex' ? kind : 'none'
    return { kind: k, types: types ? parseTypes(types) : DEFAULT_TYPES, pattern, help }
  }

  async setCommitConvention(c: CommitConvention): Promise<void> {
    const set = async (key: string, val: string) => {
      if (val) await this.g.raw(['config', '--local', key, val])
      else await this.g.raw(['config', '--local', '--unset', key]).catch(() => {})
    }
    const kind = c.kind === 'conventional' || c.kind === 'regex' ? c.kind : ''
    if (kind === 'regex' && c.pattern) new RegExp(c.pattern) // throws a readable SyntaxError
    await set('gitwerk.commitConvention', kind)
    const types = parseTypes((c.types ?? []).join(','))
    await set('gitwerk.commitTypes', kind === 'conventional' && types.join(',') !== DEFAULT_TYPES.join(',') ? types.join(',') : '')
    await set('gitwerk.commitPattern', kind === 'regex' ? (c.pattern ?? '') : '')
    await set('gitwerk.commitHelp', kind === 'regex' ? (c.help ?? '').trim() : '')
  }

  /** Text of commit.template (relative paths: from the repository root, ~ = home), '' if none. */
  async commitTemplate(): Promise<string> {
    const p = await this.getConfig('commit.template')
    if (!p) return ''
    const home = process.env.HOME ?? ''
    const full = p.startsWith('~/') ? join(home, p.slice(2)) : resolve(this.info.path, p)
    return readFile(full, 'utf8').then(cleanTemplate, () => '')
  }

  async commitRules(): Promise<CommitRules> {
    const [convention, template] = await Promise.all([this.commitConvention(), this.commitTemplate()])
    return { convention, template }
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
    if (cfg.convention) await this.setCommitConvention(cfg.convention)
  }

  // ---- patch export & import ------------------------------------------------

  async formatPatch(hash: string): Promise<string> {
    return this.g.raw(['format-patch', '-1', '--stdout', hash])
  }

  async applyPatchFile(filePath: string, asCommit: boolean): Promise<void> {
    if (asCommit) await this.g.raw(['am', filePath])
    else await this.g.raw(['apply', filePath])
  }

  // ---- 3-way conflict stages ------------------------------------------------

  async conflictStages(path: string): Promise<ConflictStages> {
    const content = await this.readWorkFile(path)
    const stage = (n: 1 | 2 | 3) => this.g.raw(['show', `:${n}:${path}`]).catch(() => null)
    const [base, ours, theirs] = await Promise.all([stage(1), stage(2), stage(3)])
    return { content, base, ours, theirs }
  }

  // ---- merge cockpit ------------------------------------------------------------

  /** The commit being merged, picked, reverted or replayed ("theirs"), if any. */
  private async theirsRef(): Promise<string | null> {
    for (const ref of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD']) {
      // -q prints nothing for a missing ref; simple-git does not reject on that exit code
      const ok = await this.g.raw(['rev-parse', '-q', '--verify', `${ref}^{commit}`]).then(
        (x) => !!x.trim(),
        () => false
      )
      if (ok) return ref
    }
    return null
  }

  /** Where a rebase stands: commit n of m and the commit being replayed. */
  private async rebaseStep(): Promise<MergeOverview['step']> {
    const num = async (...names: string[]) => {
      for (const n of names) {
        const v = await readFile(join(this.gitDir, n), 'utf8').then(
          (x) => Number(x.trim()),
          () => NaN
        )
        if (Number.isFinite(v)) return v
      }
      return NaN
    }
    const current = await num('rebase-merge/msgnum', 'rebase-apply/next')
    const total = await num('rebase-merge/end', 'rebase-apply/last')
    if (!Number.isFinite(current) || !Number.isFinite(total)) return null
    const line = await this.g.raw(['log', '-1', '--format=%h%x1f%s', 'REBASE_HEAD']).then(
      (x) => x.trim(),
      () => ''
    )
    const [hash = '', subject = ''] = line.split('\x1f')
    return { current, total, hash, subject }
  }

  /** Everything the merge cockpit shows: operation, rebase progress and the open blocks per file. */
  async mergeOverview(): Promise<MergeOverview> {
    const operation = await this.operation()
    const st = await this.g.raw(['diff', '--name-only', '--diff-filter=U']).then(
      (x) => x.split('\n').filter(Boolean),
      () => [] as string[]
    )
    const contents = await Promise.all(st.map(async (path) => ({ path, content: await this.readWorkFile(path).catch(() => '') })))
    const [rerere, check] = await Promise.all([this.rerereEnabled(), this.mergeCheckCommand()])
    const reused = rerere ? await this.rerereReused(contents) : new Set<string>()
    const files = contents.map(({ path, content }) => {
      const blocks = parseConflicts(content).filter((p) => p.kind === 'conflict')
      return {
        path,
        blocks: blocks.length,
        trivial: blocks.filter((b) => b.kind === 'conflict' && trivialResolution(b)).length,
        lockfile: !!lockfileTool(path),
        reused: reused.has(path)
      }
    })
    return { operation, step: operation === 'rebase' ? await this.rebaseStep() : null, files, rerere, check }
  }

  // ---- git rerere ---------------------------------------------------------------
  // With rerere on, git records how each conflict was resolved (at commit / --continue) and
  // replays it the next time the same conflict appears. A replayed file keeps its unmerged
  // state but has no markers left; its content is exactly a recorded postimage, which is how
  // Gitwerk tells it apart from a file someone else resolved.

  private async commonDir(): Promise<string> {
    return (await this.g.raw(['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim()
  }

  /** Same rule as git: rerere.enabled, or when unset, an existing rr-cache folder. */
  async rerereEnabled(): Promise<boolean> {
    const v = await this.g.raw(['config', '--bool', '--get', 'rerere.enabled']).then(
      (x) => x.trim(),
      () => ''
    )
    if (v) return v === 'true'
    // the settings write to GITWERK_GIT_CONFIG when it is set (tests), which git here does not read
    if (process.env.GITWERK_GIT_CONFIG && (await rerereGlobal())) return true
    return stat(join(await this.commonDir(), 'rr-cache')).then(
      (x) => x.isDirectory(),
      () => false
    )
  }

  /** Records the conflicts that are open now, e.g. right after turning rerere on in the middle of a merge. */
  async rerereRecord(): Promise<void> {
    // explicit: called right after turning rerere on, before every git here may see that setting
    if (await this.operation()) await this.g.raw(['-c', 'rerere.enabled=true', 'rerere']).catch(() => '')
  }

  /** The files (without markers) whose content is a resolution rerere recorded earlier. */
  private async rerereReused(files: { path: string; content: string }[]): Promise<Set<string>> {
    const out = new Set<string>()
    const cands = files.filter((f) => f.content && !/^<{7}/m.test(f.content))
    if (!cands.length) return out
    const cache = join(await this.commonDir(), 'rr-cache')
    const ids = (await readdir(cache).catch(() => [] as string[])).slice(0, 5000)
    const bySize = new Map<number, string[]>()
    for (const id of ids) {
      for (const name of await readdir(join(cache, id)).catch(() => [] as string[])) {
        if (!name.startsWith('postimage')) continue
        const file = join(cache, id, name)
        const size = await stat(file).then(
          (x) => x.size,
          () => -1
        )
        if (size >= 0) bySize.set(size, [...(bySize.get(size) ?? []), file])
      }
    }
    for (const f of cands) {
      for (const file of bySize.get(Buffer.byteLength(f.content)) ?? []) {
        if ((await readFile(file, 'utf8').catch(() => null)) === f.content) {
          out.add(f.path)
          break
        }
      }
    }
    return out
  }

  // ---- project check after resolving ------------------------------------------------

  /**
   * The command that checks the project once the conflicts are solved: `gitwerk.mergeCheck`
   * from the git config, else a typecheck/check/lint script of package.json, `cargo check`
   * or `go build ./...`. Null if there is nothing to run.
   */
  async mergeCheckCommand(): Promise<string | null> {
    const custom = await this.g.raw(['config', '--get', 'gitwerk.mergeCheck']).then(
      (x) => x.trim(),
      () => ''
    )
    if (custom) return custom
    const has = (f: string) =>
      access(join(this.info.path, f)).then(
        () => true,
        () => false
      )
    // package.json may itself be conflicted (markers) or broken: then there is no script to offer yet
    const pkg = await readFile(join(this.info.path, 'package.json'), 'utf8')
      .then((x) => JSON.parse(x) as { scripts?: Record<string, string> })
      .catch(() => null)
    const script = ['typecheck', 'check', 'lint'].find((n) => typeof pkg?.scripts?.[n] === 'string')
    if (script) {
      const pm = (await has('pnpm-lock.yaml'))
        ? 'pnpm'
        : (await has('yarn.lock'))
          ? 'yarn'
          : (await has('bun.lockb')) || (await has('bun.lock'))
            ? 'bun'
            : 'npm'
      return `${pm} run ${script}`
    }
    if (await has('Cargo.toml')) return 'cargo check'
    if (await has('go.mod')) return 'go build ./...'
    return null
  }

  /** Runs the project check in the working tree; the result carries the last lines of output. */
  async runMergeCheck(): Promise<MergeCheckResult> {
    const command = await this.mergeCheckCommand()
    if (!command) throw new Error(tr('Kein Prüfbefehl gefunden. Lege einen fest mit: git config gitwerk.mergeCheck "<Befehl>"'))
    return new Promise((done) => {
      exec(command, { cwd: this.info.path, timeout: 10 * 60_000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
        // oxlint-disable-next-line no-control-regex -- strips ANSI colour codes
        const text = `${stdout}${stderr ? (stdout ? '\n' : '') + stderr : ''}`.replace(/\x1b\[[0-9;]*m/g, '').trimEnd()
        const tail = text.split('\n').slice(-80).join('\n')
        const why = err && (err as { killed?: boolean }).killed ? tr('Abgebrochen nach 10 Minuten.') : ''
        done({ ok: !err, command, output: [tail, why].filter(Boolean).join('\n') })
      })
    })
  }

  /**
   * Why each conflict block of a file conflicts: the block's text in the merge base, what kind
   * of conflict it is, and who changed its lines per side – `git blame` of the block's lines in
   * the HEAD version and in the incoming version, keeping only commits after the merge base.
   * A side that deleted the lines has nothing to blame; it lists the commits that touched the file.
   */
  async conflictContext(path: string): Promise<ConflictContext> {
    const content = await this.readWorkFile(path)
    const parts = parseConflicts(content)
    const ranges = blockRanges(parts)
    const theirs = await this.theirsRef()
    const base = theirs
      ? await this.g.raw(['merge-base', 'HEAD', theirs]).then(
          (x) => x.trim(),
          () => ''
        )
      : ''
    // commits after the merge base on either side (simple-git does not report the exit code of --is-ancestor)
    const fresh = new Set<string>()
    if (base) {
      for (const side of ['HEAD', theirs!]) {
        const out = await this.g.raw(['rev-list', '--max-count=5000', `${base}..${side}`]).catch(() => '')
        for (const h of out.split('\n')) if (h) fresh.add(h.trim())
      }
    }
    const info = new Map<string, CommitRef | null>()
    const describe = async (hash: string): Promise<CommitRef | null> => {
      if (info.has(hash)) return info.get(hash)!
      let ref: CommitRef | null = null
      if (!base || fresh.has(hash)) {
        const line = await this.g.raw(['log', '-1', '--format=%h%x1f%an%x1f%at%x1f%s%x1f%b', hash]).then(
          (x) => x.trim(),
          () => ''
        )
        const [short, author, at, subject, body = ''] = line.split('\x1f')
        const rest = body.trim().slice(0, 600)
        if (short) ref = { hash, short, author, date: Number(at) * 1000, subject, pr: prNumberIn(subject), ...(rest ? { body: rest } : {}) }
      }
      info.set(hash, ref)
      return ref
    }
    const blame = async (rev: string | null, range: [number, number] | null): Promise<CommitRef[]> => {
      if (!rev || !range) return []
      const out = await this.g.raw(['blame', '--line-porcelain', '-L', `${range[0]},${range[1]}`, rev, '--', path]).catch(() => '')
      const count = new Map<string, number>()
      for (const m of out.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) count.set(m[1], (count.get(m[1]) ?? 0) + 1)
      const refs: { ref: CommitRef; n: number }[] = []
      for (const [h, n] of count) {
        const ref = await describe(h)
        if (ref) refs.push({ ref, n })
      }
      return refs
        .sort((a, b) => b.n - a.n || b.ref.date - a.ref.date)
        .slice(0, 3)
        .map((x) => x.ref)
    }
    const touched = new Map<string, Promise<CommitRef[]>>()
    const fileCommits = (rev: string | null): Promise<CommitRef[]> => {
      if (!rev || !base) return Promise.resolve([])
      if (!touched.has(rev)) {
        touched.set(
          rev,
          this.g.raw(['log', '-3', '--format=%H', `${base}..${rev}`, '--', path]).then(
            async (out) =>
              (
                await Promise.all(
                  out
                    .split('\n')
                    .filter(Boolean)
                    .map((h) => describe(h.trim()))
                )
              ).filter((r): r is CommitRef => !!r),
            () => []
          )
        )
      }
      return touched.get(rev)!
    }
    const bases = blockBases(parts, (await this.diff3Parts(path)) ?? [])
    const blocks: ConflictContext['blocks'] = []
    let n = 0
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      const r = ranges[i]
      if (p.kind !== 'conflict' || !r) continue
      const b = p.base ?? bases[n] ?? null
      n++
      let [o, t] = await Promise.all([blame('HEAD', r.ours), blame(theirs, r.theirs)])
      const oursFile = !r.ours && !o.length
      const theirsFile = !r.theirs && !t.length
      if (oursFile) o = await fileCommits('HEAD')
      if (theirsFile) t = await fileCommits(theirs)
      blocks.push({
        ours: o,
        theirs: t,
        base: b,
        kind: conflictKind(p.ours, p.theirs, b),
        ...(oursFile ? { oursFile } : {}),
        ...(theirsFile ? { theirsFile } : {})
      })
    }
    return { blocks }
  }

  /** The conflict rendered again with the merge base of each block (`git merge-file --zdiff3` on the three stages). */
  private async diff3Parts(path: string): Promise<Part[] | null> {
    const show = (n: 1 | 2 | 3) => this.g.raw(['show', `:${n}:${path}`]).catch(() => null)
    const [b, o, t] = await Promise.all([show(1), show(2), show(3)])
    if (o === null || t === null) return null
    const dir = await mkdtemp(join(tmpdir(), 'gitwerk-diff3-'))
    try {
      await Promise.all([writeFile(join(dir, 'ours'), o), writeFile(join(dir, 'base'), b ?? ''), writeFile(join(dir, 'theirs'), t)])
      const out = await new Promise<string>((done) =>
        // exit code = number of conflicts; only a signal or a negative code is a real failure
        execFile(
          'git',
          [
            'merge-file',
            '-p',
            '--zdiff3',
            '-L',
            'ours',
            '-L',
            'base',
            '-L',
            'theirs',
            join(dir, 'ours'),
            join(dir, 'base'),
            join(dir, 'theirs')
          ],
          { maxBuffer: 64 * 1024 * 1024 },
          (err, stdout) => done(!err || (typeof err.code === 'number' && err.code > 0) ? stdout : '')
        )
      )
      return out ? parseConflicts(out) : null
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  /**
   * Resolves the blocks that need no decision. A file whose blocks are all trivial is
   * marked as resolved; a file with open blocks left keeps them and stays conflicted.
   */
  async applyTrivial(paths?: string[]): Promise<{ blocks: number; files: number }> {
    const list: string[] =
      paths ?? (await this.g.raw(['diff', '--name-only', '--diff-filter=U']).then((x) => x.split('\n').filter(Boolean)))
    let blocks = 0
    let files = 0
    for (const path of list) {
      const content = await this.readWorkFile(path).catch(() => null)
      if (content === null) continue
      const r = resolveTrivial(content)
      if (!r.resolved) continue
      blocks += r.resolved
      await writeFile(this.safePath(path), r.text)
      if (r.left === 0) {
        await this.g.raw(['add', '--', path])
        await this.addMergeNote(path, tr('trivial'))
        files++
      }
    }
    return { blocks, files }
  }

  /**
   * Regenerates a conflicted lockfile from its (already resolved) manifest instead of
   * merging it by hand: take our version, let the package manager rewrite it, stage it.
   */
  async regenerateLockfile(path: string): Promise<string> {
    const tool = lockfileTool(path)
    if (!tool) throw new Error(tr('{path} ist keine bekannte Lockfile.', { path }))
    const conflicted = await this.g.raw(['diff', '--name-only', '--diff-filter=U']).then((x) => x.split('\n').filter(Boolean))
    if (conflicted.includes(tool.manifest))
      throw new Error(tr('Erst {manifest} lösen – die Lockfile wird daraus neu erzeugt.', { manifest: tool.manifest }))
    await this.g.raw(['checkout', '--ours', '--', path]).catch(() => this.g.raw(['checkout', '--theirs', '--', path]))
    const dir = join(this.info.path, path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
    const [cmd, ...args] = tool.cmd
    await new Promise<void>((done, fail) => {
      execFile(
        cmd,
        args,
        { cwd: dir, timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024, shell: process.platform === 'win32' },
        (err, _out, errOut) => {
          if (!err) return done()
          const missing = (err as NodeJS.ErrnoException).code === 'ENOENT'
          fail(
            new Error(
              missing
                ? tr('{cmd} ist nicht installiert.', { cmd })
                : `${tool.cmd.join(' ')}: ${String(errOut || err.message)
                    .trim()
                    .split('\n')
                    .slice(-6)
                    .join('\n')}`
            )
          )
        }
      )
    })
    await this.g.raw(['add', '--', path])
    await this.addMergeNote(path, tr('neu erzeugt ({cmd})', { cmd: tool.cmd.join(' ') }))
    return tool.cmd.join(' ')
  }

  // ---- bucket / selective path commit (virtual lanes) -----------------------

  /**
   * Commits only the given paths (leaving all other modified/staged files intact).
   * Optionally creates and switches to `newBranch` first to split a bucket into its own branch.
   */
  async commitPaths(paths: string[], message: string, newBranch?: string): Promise<void> {
    if (!paths.length) throw new Error(tr('Keine Dateien im Bucket ausgewählt.'))
    if (!message.trim()) throw new Error(tr('Die Commit-Nachricht ist leer.'))
    if (newBranch) {
      await this.g.raw(['checkout', '-b', newBranch])
    }
    // Check which paths are currently untracked so we can intent-to-add them (-N)
    const statusOut = await this.g.raw(['status', '--porcelain=v1', '-uall', '--', ...paths])
    const untracked: string[] = []
    for (const line of statusOut.split('\n').filter(Boolean)) {
      if (line.startsWith('?? ')) untracked.push(line.slice(3))
    }
    if (untracked.length) {
      await this.g.raw(['add', '-N', '--', ...untracked])
    }
    await this.g.raw(['commit', '--only', '-m', message, '--', ...paths])
  }

  // ---- persistent safety net snapshots --------------------------------------

  async captureSnapshotData(): Promise<{ branch: string | null; head: string; stashSha: string | null; dirty: boolean }> {
    const s = await this.snap()
    const porcelain = (await this.g.raw(['status', '--porcelain=v1'])).trim()
    const dirty = porcelain.length > 0
    let stashSha: string | null = null
    if (dirty && s.head) {
      const created = (await this.g.raw(['stash', 'create', 'gitwerk-safety-snapshot']).catch(() => '')).trim()
      if (created) stashSha = created
    }
    return { branch: s.branch, head: s.head ?? '', stashSha, dirty }
  }

  async restoreFromSnapshot(entry: SnapshotEntry): Promise<void> {
    if (!entry.head) throw new Error(tr('Snapshot enthält keinen gültigen Commit.'))
    // Abort any running merge/rebase/cherry-pick/revert cleanly before restoring
    const op = await this.operation()
    if (op) await this.abortOperation().catch(() => {})
    if (entry.branch) {
      const exists = await this.g.raw(['rev-parse', '--verify', '-q', `refs/heads/${entry.branch}`]).then(
        () => true,
        () => false
      )
      if (exists) {
        await this.g.raw(['checkout', '-f', entry.branch])
        await this.g.raw(['reset', '--hard', entry.head])
      } else {
        await this.g.raw(['checkout', '-B', entry.branch, entry.head])
      }
    } else {
      await this.g.raw(['checkout', '-f', '--detach', entry.head])
    }
    if (entry.stashSha) {
      await this.g.raw(['stash', 'apply', '--index', entry.stashSha]).catch(async () => {
        await this.g.raw(['stash', 'apply', entry.stashSha!])
      })
    }
  }

  // ---- stacked branches & 1-click restack -----------------------------------

  async branchStacks(): Promise<BranchStack[]> {
    const base = await this.defaultBranch()
    if (!base) return []
    const out = await this.g.raw(['for-each-ref', '--format=%(HEAD)%1f%(refname:short)%1f%(objectname)', 'refs/heads'])
    const locals = out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [h, name, sha] = l.split(US)
        return { name, sha, current: h === '*' }
      })
    const baseInfo = locals.find((b) => b.name === base)
    if (!baseInfo) return []
    const others = locals.filter((b) => b.name !== base)
    if (others.length === 0) return []

    const countBetween = async (a: string, b: string) =>
      Number((await this.g.raw(['rev-list', '--count', `${a}..${b}`]).catch(() => '0')).trim()) || 0
    const mbase = async (a: string, b: string) => (await this.g.raw(['merge-base', a, b]).catch(() => '')).trim()

    // Determine the direct parent for each non-base branch
    const parentOf = new Map<string, { parent: string; ahead: number; behindParent: number; needsRestack: boolean }>()

    for (const b of others) {
      let bestParent: string = base
      let bestDist = await countBetween(baseInfo.sha, b.sha)
      let bestBehind = await countBetween(b.sha, baseInfo.sha)
      let needsRestack = bestBehind > 0

      // 1. Check strict ancestors among other local branches (cleanly stacked)
      for (const cand of others) {
        if (cand.name === b.name || cand.sha === b.sha) continue
        const mb = await mbase(cand.sha, b.sha)
        if (mb === cand.sha) {
          const dist = await countBetween(cand.sha, b.sha)
          if (dist < bestDist) {
            bestParent = cand.name
            bestDist = dist
            bestBehind = 0
            needsRestack = false
          }
        }
      }

      // 2. If only base is a strict ancestor, check if another branch shares commits beyond base
      // (meaning that parent branch moved forward / was amended and this branch needs restacking)
      if (bestParent === base) {
        let bestShared = 0
        for (const cand of others) {
          if (cand.name === b.name || cand.sha === b.sha) continue
          const mb = await mbase(cand.sha, b.sha)
          if (!mb || mb === b.sha || mb === baseInfo.sha) continue
          const sharedBeyondBase = await countBetween(baseInfo.sha, mb)
          if (sharedBeyondBase > bestShared) {
            bestShared = sharedBeyondBase
            bestParent = cand.name
            bestDist = await countBetween(mb, b.sha)
            bestBehind = await countBetween(mb, cand.sha)
            needsRestack = bestBehind > 0
          }
        }
      }

      parentOf.set(b.name, { parent: bestParent, ahead: bestDist, behindParent: bestBehind, needsRestack })
    }

    // Break any cycles (e.g. A <-> B when A was amended/advanced after B branched off A):
    // attach the lexicographically earlier / root branch to `base` so B remains stacked on A.
    for (const b of others) {
      const seen = new Set<string>()
      let cur = b.name
      while (cur !== base && parentOf.has(cur)) {
        if (seen.has(cur)) {
          // cur is part of a cycle; pick the root-most member in the cycle to attach to base
          const cycleMembers = [...seen]
          cycleMembers.sort((x, y) => x.localeCompare(y))
          const root = cycleMembers[0]
          const rSha = locals.find((x) => x.name === root)!.sha
          const ahead = await countBetween(baseInfo.sha, rSha)
          const behind = await countBetween(rSha, baseInfo.sha)
          parentOf.set(root, { parent: base, ahead, behindParent: behind, needsRestack: behind > 0 })
          break
        }
        seen.add(cur)
        cur = parentOf.get(cur)!.parent
      }
    }

    // Build adjacency list from parent -> children
    const children = new Map<string, string[]>()
    for (const b of others) {
      const p = parentOf.get(b.name)!.parent
      const arr = children.get(p) ?? []
      arr.push(b.name)
      children.set(p, arr)
    }

    // Extract linear chains (stacks) rooted at `base`
    const stacks: BranchStack[] = []
    const byName = new Map(locals.map((b) => [b.name, b]))

    function walk(node: string, path: StackBranch[]) {
      const kids = children.get(node) ?? []
      if (kids.length === 0) {
        if (path.length > 0) stacks.push({ base: base!, branches: path })
        return
      }
      for (const k of kids) {
        const info = parentOf.get(k)!
        const br = byName.get(k)!
        const item: StackBranch = {
          name: k,
          parent: info.parent,
          ahead: info.ahead,
          behindParent: info.behindParent,
          needsRestack: info.needsRestack || path.some((x) => x.needsRestack),
          current: br.current
        }
        walk(k, [...path, item])
      }
    }

    walk(base, [])
    // Sort multi-branch stacks first, then stacks needing restack, then alphabetically
    stacks.sort(
      (a, b) =>
        b.branches.length - a.branches.length ||
        Number(b.branches.some((x) => x.needsRestack)) - Number(a.branches.some((x) => x.needsRestack)) ||
        a.branches[0].name.localeCompare(b.branches[0].name)
    )
    return stacks
  }

  /**
   * Restacks an ordered stack `[base, b1, b2, ...]` by replaying each branch onto its updated parent.
   * Stops cleanly if a rebase hits a conflict so the user can resolve it in Gitwerk.
   */
  async restackStack(branches: string[]): Promise<{ restacked: string[]; stoppedAt?: string }> {
    if (branches.length < 2) return { restacked: [] }
    const orig = (await this.snap()).branch
    // Snapshot original tips BEFORE moving anything so `--onto parent oldParentTip branch` works accurately
    const oldTips = new Map<string, string>()
    for (const b of branches) {
      oldTips.set(b, (await this.g.raw(['rev-parse', b])).trim())
    }
    const restacked: string[] = []
    for (let i = 1; i < branches.length; i++) {
      const parent = branches[i - 1]
      const branch = branches[i]
      const oldParentTip = oldTips.get(parent)!
      const mb = (await this.g.raw(['merge-base', oldParentTip, branch]).catch(() => oldParentTip)).trim() || oldParentTip
      const newParentTip = (await this.g.raw(['rev-parse', parent])).trim()
      // Skip if branch is already directly on top of newParentTip
      const behindCount = Number((await this.g.raw(['rev-list', '--count', `${branch}..${newParentTip}`]).catch(() => '0')).trim()) || 0
      if (behindCount === 0) continue
      try {
        await this.g.raw(['rebase', '--onto', parent, mb, branch])
        restacked.push(branch)
      } catch {
        return { restacked, stoppedAt: branch }
      }
    }
    if (orig) await this.g.raw(['checkout', orig]).catch(() => {})
    return { restacked }
  }

  /** Force-pushes (with lease) all non-base branches in a stack to origin. */
  async pushStack(branches: string[], o: RemoteOpts = {}): Promise<void> {
    if (!branches.length) return
    const remote = await this.defaultRemote()
    if (!remote) throw new Error(tr('Kein Remote konfiguriert.'))
    await remoteGit(this.info.path, o).raw(['push', '--force-with-lease', '--force-if-includes', '--set-upstream', remote, ...branches])
  }
}

function parseNameStatusZ(out: string): FileChange[] {
  const parts = out.split('\0').filter((p) => p !== '')
  const files: FileChange[] = []
  for (let i = 0; i < parts.length;) {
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
  const get = (key: string) =>
    g.raw(['config', ...identityScope(), '--get', key]).then(
      (o) => o.trim(),
      () => ''
    )
  const [name, email] = await Promise.all([get('user.name'), get('user.email')])
  return { name, email }
}

export async function setGlobalIdentity(name: string, email: string): Promise<void> {
  const n = name.trim()
  const e = email.trim()
  if (!n || /[\n<>]/.test(n)) throw new Error(tr('Bitte einen Namen ohne Zeilenumbrüche und spitze Klammern eingeben.'))
  if (!/^[^\s@<>]+@[^\s@<>]+$/.test(e)) throw new Error(tr('Bitte eine gültige E-Mail-Adresse eingeben.'))
  const g = simpleGit()
  await g.raw(['config', ...identityScope(), 'user.name', n])
  await g.raw(['config', ...identityScope(), 'user.email', e])
}

// ---- commit signing ----------------------------------------------------------

/** Whether commits are signed, with which format and key (global git config). */
export async function signingConfig(): Promise<SigningConfig> {
  const g = simpleGit()
  const get = (key: string) =>
    g.raw(['config', ...identityScope(), '--get', key]).then(
      (o) => o.trim(),
      () => ''
    )
  const [sign, tag, format, key] = await Promise.all([get('commit.gpgsign'), get('tag.gpgsign'), get('gpg.format'), get('user.signingkey')])
  return { commits: sign === 'true', tags: tag === 'true', format: format === 'ssh' ? 'ssh' : format === 'x509' ? 'x509' : 'openpgp', key }
}

export async function setSigningConfig(c: SigningConfig): Promise<void> {
  const g = simpleGit()
  const set = (key: string, value: string) =>
    value ? g.raw(['config', ...identityScope(), key, value]) : g.raw(['config', ...identityScope(), '--unset', key]).catch(() => '')
  if (!['openpgp', 'ssh', 'x509'].includes(c.format)) throw new Error(tr('Ungültiges Format.'))
  const key = String(c.key ?? '').trim()
  if (/[\n\r]/.test(key)) throw new Error(tr('Ungültiger Schlüssel.'))
  if (c.commits && !key && c.format === 'ssh') throw new Error(tr('Für SSH-Signaturen bitte den Pfad zum öffentlichen Schlüssel angeben.'))
  await set('gpg.format', c.format === 'openpgp' ? '' : c.format)
  await set('user.signingkey', key)
  await set('commit.gpgsign', c.commits ? 'true' : '')
  await set('tag.gpgsign', c.tags ? 'true' : '')
}

/** rerere.enabled in the global git config. */
export async function rerereGlobal(): Promise<boolean> {
  const v = await simpleGit()
    .raw(['config', ...identityScope(), '--bool', '--get', 'rerere.enabled'])
    .then(
      (o) => o.trim(),
      () => ''
    )
  return v === 'true'
}

/** Turns rerere on or off globally. Off is written as false: with the setting unset git would still use an existing rr-cache. */
export async function setRerereGlobal(on: boolean): Promise<void> {
  await simpleGit().raw(['config', ...identityScope(), 'rerere.enabled', on ? 'true' : 'false'])
}

/** A quick look at a repository for the start page: branch, ahead/behind, changes and the last commit. */
export async function repoSummary(path: string): Promise<RepoSummary> {
  const base: RepoSummary = {
    path,
    name: basename(path),
    missing: true,
    branch: null,
    detached: false,
    changes: 0,
    ahead: 0,
    behind: 0,
    subject: null,
    date: null
  }
  try {
    await access(path)
    const g = git(path)
    const st = await g.raw(['status', '--porcelain=v2', '--branch', '--untracked-files=normal'])
    const out = { ...base, missing: false }
    for (const line of st.split('\n')) {
      if (line.startsWith('# branch.head ')) {
        const h = line.slice(14)
        out.detached = h === '(detached)'
        out.branch = out.detached ? null : h
      } else if (line.startsWith('# branch.ab ')) {
        const m = /\+(\d+) -(\d+)/.exec(line)
        if (m) [out.ahead, out.behind] = [Number(m[1]), Number(m[2])]
      } else if (line && !line.startsWith('#')) out.changes++
    }
    const last = await g.raw(['log', '-1', '--format=%s%x00%ct']).catch(() => '')
    if (last.trim()) {
      const [subject, ct] = last.trim().split('\0')
      out.subject = subject
      out.date = Number(ct) * 1000
    }
    return out
  } catch {
    return base
  }
}

/** "ahead 2, behind 1" (from %(upstream:track,nobracket)) of a branch with an upstream; "" = in sync */
export function parseTrack(track: string): { ahead?: number; behind?: number } {
  if (track === 'gone') return {}
  return { ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0), behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0) }
}

/**
 * Parses `git diff --numstat -z`: "add\tdel\tpath\0", renames as "add\tdel\t\0from\0to\0".
 * Binary files ("-\t-") are left out.
 */
export function parseNumstat(out: string): Map<string, [number, number]> {
  const map = new Map<string, [number, number]>()
  const parts = out.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(parts[i])
    if (!m) continue
    let path = m[3]
    if (path === '') {
      path = parts[i + 2] ?? ''
      i += 2
    }
    if (m[1] !== '-' && path) map.set(path, [Number(m[1]), Number(m[2])])
  }
  return map
}
