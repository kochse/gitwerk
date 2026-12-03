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
}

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
  createBranch(name: string, checkout: boolean): Promise<Result<null>>
  deleteBranch(name: string): Promise<Result<null>>
  merge(branch: string): Promise<Result<string>>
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
