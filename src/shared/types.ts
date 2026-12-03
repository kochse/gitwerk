export type Result<T> = { ok: true; data: T } | { ok: false; error: string }

export interface RepoInfo {
  path: string
  name: string
}

export interface FileChange {
  path: string
  /** Original path for renames */
  from?: string
  /** Single-letter status: M, A, D, R, C, U (conflict), ? (untracked) */
  code: string
}

export interface StatusInfo {
  branch: string | null
  tracking: string | null
  ahead: number
  behind: number
  detached: boolean
  staged: FileChange[]
  unstaged: FileChange[]
  conflicted: string[]
  /** Merge, rebase, cherry-pick or revert waiting for conflicts to be resolved */
  operation: Operation
  /** Label of the action "Rückgängig" would undo */
  undo: string | null
}

export type AiCommitResult =
  | { summary: string; body: string; /** the diff was too large and was cut */ truncated: boolean }
  | { needKey: true; /** a key was found but rejected */ invalid: boolean }

export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null
export type ResetMode = 'soft' | 'mixed' | 'hard'
export type PatchMode = 'stage' | 'unstage' | 'discard'

export interface Commit {
  hash: string
  parents: string[]
  author: string
  email: string
  date: number
  refs: string[]
  subject: string
}

export interface CommitDetails extends Commit {
  body: string
  files: FileChange[]
}

export interface BranchInfo {
  name: string
  current: boolean
  remote: boolean
  commit: string
}

export interface StashInfo {
  index: number
  message: string
  hash: string
}

export interface RefsInfo {
  branches: BranchInfo[]
  tags: string[]
  remotes: string[]
  stashes: StashInfo[]
}

export type DiffSource =
  | { kind: 'working'; path: string; staged: boolean; untracked: boolean }
  | { kind: 'commit'; hash: string; path: string }

export interface GitApi {
  openDialog(): Promise<Result<RepoInfo | null>>
  open(path: string): Promise<Result<RepoInfo>>
  clone(url: string): Promise<Result<RepoInfo | null>>
  recent(): Promise<Result<string[]>>
  current(): Promise<Result<RepoInfo | null>>
  close(): Promise<Result<null>>
  status(): Promise<Result<StatusInfo>>
  log(opts: { all: boolean; limit: number }): Promise<Result<Commit[]>>
  refs(): Promise<Result<RefsInfo>>
  diff(src: DiffSource): Promise<Result<string>>
  commitDetails(hash: string): Promise<Result<CommitDetails>>
  stage(paths: string[]): Promise<Result<null>>
  unstage(paths: string[]): Promise<Result<null>>
  discard(file: FileChange): Promise<Result<null>>
  commit(message: string, amend: boolean): Promise<Result<null>>
  lastMessage(): Promise<Result<string>>
  checkout(branch: string, remote: boolean): Promise<Result<null>>
  createBranch(name: string, checkout: boolean, at?: string): Promise<Result<null>>
  renameBranch(from: string, to: string): Promise<Result<null>>
  checkoutCommit(hash: string): Promise<Result<null>>
  createTag(name: string, at: string, message: string): Promise<Result<null>>
  deleteTag(name: string): Promise<Result<null>>
  cherryPick(hash: string): Promise<Result<null>>
  revert(hash: string): Promise<Result<null>>
  reset(hash: string, mode: ResetMode): Promise<Result<null>>
  rebase(onto: string): Promise<Result<null>>
  mergeInto(source: string, target: string): Promise<Result<null>>
  rebaseOnto(branch: string, onto: string): Promise<Result<null>>
  abortOperation(): Promise<Result<null>>
  continueOperation(): Promise<Result<null>>
  resolveConflict(path: string, side: 'ours' | 'theirs'): Promise<Result<null>>
  readFile(path: string): Promise<Result<string>>
  saveResolved(path: string, content: string): Promise<Result<null>>
  applyPatch(patch: string, mode: PatchMode): Promise<Result<null>>
  undo(): Promise<Result<string>>
  aiCommitMessage(amend: boolean): Promise<Result<AiCommitResult>>
  setAiKey(key: string): Promise<Result<null>>
  copy(text: string): Promise<Result<null>>
  deleteBranch(name: string): Promise<Result<null>>
  merge(branch: string): Promise<Result<null>>
  fetch(): Promise<Result<null>>
  pull(): Promise<Result<null>>
  push(): Promise<Result<null>>
  stash(message: string): Promise<Result<null>>
  stashApply(index: number, pop: boolean): Promise<Result<null>>
  stashDrop(index: number): Promise<Result<null>>
  confirm(message: string, detail: string, okLabel: string): Promise<boolean>
  onChanged(cb: () => void): () => void
  platform: string
}
