import type { ErrorCode } from './errors'

/** A failed call carries a German message; `code` says which way out the window can offer, `detail` is git's own text. */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string; code?: ErrorCode; detail?: string }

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
  /** Active git bisect session, if any */
  bisect: BisectState | null
  /** Label of the action "Rückgängig" would undo */
  undo: string | null
}

export type AiCommitResult =
  | { summary: string; body: string; /** the diff was too large and was cut */ truncated: boolean }
  | { needKey: true; /** a key was found but rejected */ invalid: boolean }

export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null
export type ResetMode = 'soft' | 'mixed' | 'hard'
export type PatchMode = 'stage' | 'unstage' | 'discard'
export type PullMode = 'ff-only' | 'rebase' | 'merge'
export type PushMode = 'normal' | 'force-with-lease' | 'tags'
export type MergeMode = 'default' | 'no-ff' | 'squash'

export interface BisectState {
  current: string | null
  bad: string[]
  good: string[]
  skipped: string[]
  remaining: number | null
  steps: number | null
}

export interface RemoteInfo {
  name: string
  fetchUrl: string
  pushUrl: string
}

export interface RepoConfig {
  userName: string
  userEmail: string
  gpgSign: boolean
  signingKey: string
  gpgFormat: string
}

export interface CommitSignature {
  /** G = good, B = bad, U = good/unknown validity, X = expired, Y = expired key, R = revoked, E = missing key, N = none */
  status: string
  signer: string
  key: string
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

/** One movement of HEAD from `git reflog` */
export interface ReflogEntry {
  hash: string
  /** HEAD@{n} */
  selector: string
  /** commit, checkout, reset, rebase (finish), merge feature … */
  action: string
  message: string
  /** when HEAD moved (ms) */
  date: number
  /** subject of the commit HEAD moved to */
  subject: string
  /** no branch or tag contains the commit any more */
  lost: boolean
}

/** A branch that no longer exists, found from "checkout: moving from X to Y" */
export interface DeletedBranch {
  name: string
  /** where it pointed when it was last left */
  hash: string
  date: number
}

export interface ReflogInfo {
  entries: ReflogEntry[]
  deleted: DeletedBranch[]
}

export interface CommitDetails extends Commit {
  body: string
  files: FileChange[]
  signature?: CommitSignature | null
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

export interface StashDetails extends StashInfo {
  files: FileChange[]
}

export interface CompareResult {
  from: string
  to: string
  threeDot: boolean
  files: FileChange[]
  commits: Commit[]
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
  | { kind: 'stash'; index: number; path: string }
  | { kind: 'compare'; from: string; to: string; threeDot: boolean; path: string }

export interface Tabs {
  tabs: RepoInfo[]
  /** path of the shown repository; null while the start page is shown */
  active: string | null
}

/** Progress of fetch, pull, push, clone; null when it finished. */
export type RemoteProgress = { label: string; stage: string; percent: number | null } | null

export interface BlameLine {
  /** line number in the file (1-based) */
  line: number
  text: string
  hash: string
  author: string
  date: number
  summary: string
}

export type RebaseAction = 'pick' | 'reword' | 'squash' | 'fixup' | 'drop'
export interface RebaseStep {
  hash: string
  action: RebaseAction
  /** new message for reword */
  message?: string
}

export interface Worktree {
  path: string
  branch: string | null
  head: string
  /** the worktree this window shows */
  current: boolean
  locked: boolean
}

export interface Submodule {
  path: string
  sha: string
  /** ' ' ok, '-' not initialized, '+' other commit checked out, 'U' conflict */
  state: ' ' | '-' | '+' | 'U'
}

export interface SplitCommit {
  summary: string
  body: string
  /** item ids: "F2" (whole file) or "F2H1" (hunk 1 of file 2) */
  items: string[]
}
export interface SplitItem {
  id: string
  path: string
  /** hunk header or what happens to the whole file */
  label: string
}
export type AiSplitResult =
  | { commits: SplitCommit[]; items: SplitItem[]; truncated: boolean }
  | { needKey: true; invalid: boolean }

export type AiTextResult = { text: string; truncated: boolean } | { needKey: true; invalid: boolean }

export type SummarySpec = { kind: 'since'; from: string } | { kind: 'branch'; branch: string }

export interface PullRequest {
  number: number
  title: string
  url: string
  /** head branch name */
  branch: string
  base: string
  author: string
  draft: boolean
}

export interface ChecksInfo {
  state: 'success' | 'failure' | 'pending' | 'none'
  total: number
  failed: number
  pending: number
  /** page listing the checks */
  url: string
}

export interface GitHubInfo {
  owner: string
  repo: string
  url: string
  /** whether requests are authenticated (gh CLI or stored token) */
  auth: boolean
  pulls: PullRequest[]
  /** open pull request for the current branch */
  current: PullRequest | null
  /** where "PR erstellen" leads; null on the default branch or without a pushed branch */
  compareUrl: string | null
  /** checks of HEAD */
  checks: ChecksInfo | null
  error: string | null
}

export interface AppSettings {
  /** text size, 1 = 100 % */
  zoom: number
  /** an Anthropic API key is stored */
  aiKey: boolean
  /** GitHub token: stored in Gitwerk, from the gh CLI, or none */
  githubToken: 'stored' | 'gh' | 'none'
  /** global git identity ("" when not set) */
  identity: { name: string; email: string }
}

export interface GitApi {
  openDialog(): Promise<Result<RepoInfo | null>>
  initDialog(): Promise<Result<RepoInfo | null>>
  open(path: string): Promise<Result<RepoInfo>>
  clone(url: string): Promise<Result<RepoInfo | null>>
  recent(): Promise<Result<string[]>>
  current(): Promise<Result<RepoInfo | null>>
  close(): Promise<Result<null>>
  status(): Promise<Result<StatusInfo>>
  log(opts: { all: boolean; limit: number }): Promise<Result<Commit[]>>
  searchCode(query: string, regex: boolean, limit?: number): Promise<Result<Commit[]>>
  refs(): Promise<Result<RefsInfo>>
  diff(src: DiffSource): Promise<Result<string>>
  commitDetails(hash: string): Promise<Result<CommitDetails>>
  stage(paths: string[]): Promise<Result<null>>
  unstage(paths: string[]): Promise<Result<null>>
  discard(file: FileChange): Promise<Result<null>>
  commit(message: string, amend: boolean, sign?: boolean): Promise<Result<null>>
  lastMessage(): Promise<Result<string>>
  checkout(branch: string, remote: boolean): Promise<Result<null>>
  createBranch(name: string, checkout: boolean, at?: string): Promise<Result<null>>
  renameBranch(from: string, to: string): Promise<Result<null>>
  checkoutCommit(hash: string): Promise<Result<null>>
  createTag(name: string, at: string, message: string): Promise<Result<null>>
  deleteTag(name: string): Promise<Result<null>>
  pushTag(name: string, remote?: string): Promise<Result<null>>
  deleteRemoteTag(name: string, remote?: string): Promise<Result<null>>
  deleteRemoteBranch(remote: string, branch: string): Promise<Result<null>>
  cherryPick(hash: string): Promise<Result<null>>
  revert(hash: string): Promise<Result<null>>
  reset(hash: string, mode: ResetMode): Promise<Result<null>>
  rebase(onto: string): Promise<Result<null>>
  mergeInto(source: string, target: string, mode?: MergeMode): Promise<Result<null>>
  rebaseOnto(branch: string, onto: string): Promise<Result<null>>
  /** cherry-picks `hash` onto `target`, switching to it first */
  cherryPickTo(hash: string, target: string): Promise<Result<null>>
  reflog(): Promise<Result<ReflogInfo>>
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
  merge(branch: string, mode?: MergeMode): Promise<Result<null>>
  /** quiet: no progress events (automatic fetch in the background) */
  fetch(quiet?: boolean): Promise<Result<null>>
  cancelRemote(): Promise<Result<null>>
  tabs(): Promise<Result<Tabs>>
  closeTab(path: string): Promise<Result<Tabs>>
  fileLog(path: string): Promise<Result<Commit[]>>
  blame(path: string, rev?: string): Promise<Result<BlameLine[]>>
  rebasePlan(from: string): Promise<Result<Commit[]>>
  interactiveRebase(from: string, steps: RebaseStep[]): Promise<Result<null>>
  worktrees(): Promise<Result<Worktree[]>>
  addWorktree(path: string, branch: string, create: boolean): Promise<Result<null>>
  removeWorktree(path: string): Promise<Result<null>>
  submodules(): Promise<Result<Submodule[]>>
  updateSubmodules(): Promise<Result<null>>
  aiSplit(): Promise<Result<AiSplitResult>>
  applySplit(commits: SplitCommit[]): Promise<Result<null>>
  aiResolveConflict(path: string): Promise<Result<AiTextResult>>
  aiSummarize(spec: SummarySpec): Promise<Result<AiTextResult>>
  github(): Promise<Result<GitHubInfo | null>>
  githubChecks(sha: string): Promise<Result<ChecksInfo | null>>
  setGithubToken(token: string): Promise<Result<null>>
  openUrl(url: string): Promise<Result<null>>
  appSettings(): Promise<Result<AppSettings>>
  setZoom(value: number): Promise<Result<null>>
  /** writes user.name / user.email to the global git config */
  setGitIdentity(name: string, email: string): Promise<Result<null>>
  pull(mode?: PullMode): Promise<Result<null>>
  push(mode?: PushMode): Promise<Result<null>>
  stash(message: string, opts?: { paths?: string[]; stagedOnly?: boolean }): Promise<Result<null>>
  stashApply(index: number, pop: boolean): Promise<Result<null>>
  stashDrop(index: number): Promise<Result<null>>
  stashDetails(index: number): Promise<Result<StashDetails>>
  stashBranch(index: number, name: string): Promise<Result<null>>
  bisectStart(bad: string, good: string): Promise<Result<string>>
  bisectMark(mark: 'good' | 'bad' | 'skip'): Promise<Result<string>>
  bisectReset(): Promise<Result<null>>
  compare(from: string, to: string, threeDot?: boolean): Promise<Result<CompareResult>>
  restoreFileFrom(ref: string, path: string): Promise<Result<null>>
  addToGitignore(pattern: string): Promise<Result<null>>
  remoteList(): Promise<Result<RemoteInfo[]>>
  remoteAdd(name: string, url: string): Promise<Result<null>>
  remoteSetUrl(name: string, url: string): Promise<Result<null>>
  remoteRename(oldName: string, newName: string): Promise<Result<null>>
  remoteRemove(name: string): Promise<Result<null>>
  repoConfig(): Promise<Result<RepoConfig>>
  setRepoConfig(cfg: Partial<RepoConfig>): Promise<Result<null>>
  exportPatchDialog(hash: string): Promise<Result<string | null>>
  applyPatchFileDialog(asCommit: boolean): Promise<Result<string | null>>
  confirm(message: string, detail: string, okLabel: string): Promise<boolean>
  onChanged(cb: () => void): () => void
  onProgress(cb: (p: RemoteProgress) => void): () => void
  onCommand(cb: (name: string) => void): () => void
  platform: string
}
