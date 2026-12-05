import type { ErrorCode } from './errors'
import type { ConflictKind } from './conflict'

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
  /** added / deleted lines (working tree only; missing for binary files) */
  add?: number
  del?: number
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
  /** a running `git bisect` */
  bisect: BisectInfo | null
}

export interface BisectInfo {
  /** commit marked bad (has the problem) */
  bad: string | null
  /** commits marked good */
  good: string[]
  skipped: string[]
  /** commits that may still be the first bad one (bad included) */
  candidates: string[]
  /** the first bad commit, once found */
  found: string | null
  /** roughly how many more tests */
  steps: number
  /** the checked-out commit */
  current: string | null
}

export type PullMode = 'ff' | 'rebase' | 'merge'
export type PickaxeMode = 'string' | 'regex'

export interface ImageBlob {
  base64: string
  size: number
}
export interface ImagePair {
  before: ImageBlob | null
  after: ImageBlob | null
}

export interface LfsInfo {
  /** the git-lfs command is available */
  installed: boolean
  /** patterns tracked in .gitattributes */
  patterns: string[]
  /** number of files stored in LFS */
  files: number
}

export interface SigningConfig {
  /** commit.gpgsign */
  commits: boolean
  /** tag.gpgsign */
  tags: boolean
  format: 'openpgp' | 'ssh' | 'x509'
  /** user.signingkey (key id or path to an SSH public key) */
  key: string
}

export type EditorChoice = 'system' | 'vscode' | 'cursor' | 'zed' | 'sublime' | 'webstorm' | 'idea' | 'custom'
export type TerminalChoice = 'auto' | 'terminal' | 'iterm' | 'warp' | 'ghostty' | 'wt' | 'powershell' | 'cmd' | 'custom'
export type Language = 'de' | 'en'

/** stable: only regular GitHub releases; beta: prereleases too */
export type UpdateChannel = 'stable' | 'beta'

export interface UpdateCheck {
  /** available: a newer version is being downloaded; none: up to date; unsupported: no updates in this build (development, unsigned) */
  status: 'available' | 'none' | 'unsupported'
  /** the newest version found */
  version?: string
}

export interface ToolSettings {
  editor: EditorChoice
  /** command for editor = custom, e.g. "nvim-qt" */
  editorCommand: string
  terminal: TerminalChoice
  /** command for terminal = custom; runs in the repository folder */
  terminalCommand: string
}

export type ReviewSeverity = 'error' | 'warning' | 'info'
export interface ReviewFinding {
  path: string
  /** line in the new version of the file; 0 = the file as a whole */
  line: number
  severity: ReviewSeverity
  message: string
  /** found by the local secret scan, not by Claude */
  local?: boolean
}
export interface ReviewScope {
  kind: 'staged' | 'unpushed'
  /** for unpushed: the compared commits */
  from?: string
  to?: string
}
export type AiReviewResult =
  | { summary: string; findings: ReviewFinding[]; scope: ReviewScope; truncated: boolean }
  | { needKey: true; invalid: boolean; findings?: ReviewFinding[] }

export type ExplainSpec =
  | { kind: 'line'; path: string; line: number; hash: string; /** blame target; working tree when omitted */ rev?: string }
  | { kind: 'commit'; hash: string }
  | { kind: 'error'; message: string; action: string }

export interface NewPullRequest {
  title: string
  body: string
  base: string
  draft: boolean
}

export type AiCommitResult =
  | { summary: string; body: string; /** the diff was too large and was cut */ truncated: boolean }
  | { needKey: true; /** a key was found but rejected */ invalid: boolean }

export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null
export type ResetMode = 'soft' | 'mixed' | 'hard'
export type PatchMode = 'stage' | 'unstage' | 'discard'
export type MergeMode = 'default' | 'no-ff' | 'squash'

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
  /** commit message convention, stored as gitwerk.commit* in the local config */
  convention: CommitConvention
  /** path from commit.template (any config scope), '' if not set; read-only here */
  templatePath: string
}

export type ConventionKind = 'none' | 'conventional' | 'regex'

export interface CommitConvention {
  kind: ConventionKind
  /** allowed types for Conventional Commits */
  types: string[]
  /** regular expression the summary line must match (kind 'regex') */
  pattern: string
  /** shown when the summary does not match the pattern */
  help: string
}

/** What the commit box checks against: the convention and the text of commit.template. */
export interface CommitRules {
  convention: CommitConvention
  /** commit.template without comment lines, '' if none */
  template: string
}

export type ConflictPreviewOp = 'merge' | 'rebase' | 'cherry-pick'

/** Result of a dry run with `git merge-tree`, nothing in the repository changes. */
export interface ConflictPreview {
  /** files that would end in a conflict (empty: conflict-free) */
  files: string[]
  /** rebase: commits that would be replayed; the subject of the first conflicting one */
  commits?: number
  stoppedAt?: { hash: string; subject: string }
  /** rebase: true if replaying commit by commit was not possible and merge-base + tip was used */
  approximate?: boolean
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
  /** commits ahead of / behind its upstream (local branches with an upstream) */
  ahead?: number
  behind?: number
  /** committer date of the tip, unix seconds */
  date?: number
}

export interface StashInfo {
  index: number
  message: string
  hash: string
  /** unix seconds */
  date?: number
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
  | { kind: 'range'; from: string; to: string; path: string }
  | { kind: 'stash'; index: number; path: string }
  | { kind: 'compare'; from: string; to: string; threeDot: boolean; path: string }

export interface Tabs {
  tabs: RepoInfo[]
  /** path of the shown repository; null while the start page is shown */
  active: string | null
}

/** Progress of fetch, pull, push, clone; null when it finished. */
export type RemoteProgress = { label: string; stage: string; percent: number | null } | null

/** One line in the log of a Claude Code /ship run. */
export interface ShipEntry {
  kind: 'start' | 'text' | 'tool' | 'status' | 'result' | 'error'
  text: string
  /** extra lines shown smaller (e.g. a failed command's output) */
  detail?: string
  time: number
}

/** What a Claude Code run does: /ship, /steward or fix the failed CI check. */
export type ShipCommand = 'ship' | 'steward' | 'fixci' | 'resolve'

/** One local check from `.gitwerk/checks.json`: a shell command run in a temporary worktree. */
export interface LocalCheck {
  name: string
  run: string
}

export type LocalCheckStatus = 'pending' | 'running' | 'success' | 'failure' | 'skipped' | 'stopped'

export interface LocalCheckResult extends LocalCheck {
  status: LocalCheckStatus
  startedAt: number | null
  endedAt: number | null
  exitCode: number | null
}

/** How the result of a local run reaches GitHub (commit status `gitwerk/local`). */
export interface LocalChecksReport {
  /** off: no GitHub remote or no token; waiting: the commit is not on GitHub yet, sent after the next push */
  state: 'off' | 'waiting' | 'sent' | 'failed'
  message: string | null
}

/** A run of the local checks of one repository, as the main process sees it. */
export interface LocalChecksRun {
  path: string
  /** the commit that is checked */
  sha: string
  branch: string | null
  running: boolean
  startedAt: number
  endedAt: number | null
  outcome: 'success' | 'failure' | 'stopped' | 'error' | null
  checks: LocalCheckResult[]
  /** output of all checks, the newest part (older output drops off the top) */
  log: string
  /** set when the run could not start or broke (e.g. the worktree could not be created) */
  error: string | null
  report: LocalChecksReport
}

/** Configuration and last run of the local checks of the current repository. */
export interface LocalChecksInfo {
  /** checks from `.gitwerk/checks.json`; null when the file does not exist */
  checks: LocalCheck[] | null
  /** why the file could not be read */
  configError: string | null
  /** `run:` steps from `.github/workflows/*.yml`, offered when there is no configuration */
  suggestion: LocalCheck[]
  run: LocalChecksRun | null
}

/** A Claude Code /ship (or /steward, CI fix) run for one repository, as the main process sees it. */
export interface ShipState {
  path: string
  branch: string | null
  command: ShipCommand
  running: boolean
  startedAt: number
  endedAt: number | null
  /** short line on what Claude is doing right now */
  status: string | null
  entries: ShipEntry[]
  prUrl: string | null
  outcome: 'success' | 'error' | 'stopped' | null
  costUsd: number | null
  sessionId: string | null
  /** loaded after a restart: the run was still going when Gitwerk quit */
  interrupted?: boolean
}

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

/** A worktree with what the overview shows about it. */
export interface WorktreeStatus extends Worktree {
  /** the folder is gone */
  missing: boolean
  /** changed, staged and untracked files */
  changes: number
  ahead: number
  behind: number
  subject: string | null
  date: number | null
  /** the last Claude Code /ship run in this worktree (this app session) */
  ship: { running: boolean; outcome: ShipState['outcome']; status: string | null; prUrl: string | null } | null
}

/** Branch tips (full commit ids) by name: local "main", remote "origin/main". */
export interface BranchTips {
  local: Record<string, string>
  remote: Record<string, string>
}

/** When and at which branch tips a repository was last looked at. */
export interface SeenState {
  at: number
  tips: BranchTips
}

export interface NewCommit {
  hash: string
  author: string
  email: string
  date: number
  subject: string
  /** the branch it is counted for */
  branch: string
}

/** What changed in a repository since it was last marked as seen. */
export interface WhatsNew {
  since: number
  defaultBranch: string | null
  /** new commits on the default branch */
  onDefault: NewCommit[]
  /** new commits on other branches (not already on the default branch) */
  others: { branch: string; commits: NewCommit[] }[]
  added: string[]
  removed: string[]
  byAuthor: { author: string; email: string; count: number; branches: string[] }[]
  /** every new commit, for highlighting in the history */
  hashes: string[]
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

export type SummarySpec = { kind: 'since'; from: string } | { kind: 'branch'; branch: string } | { kind: 'news' }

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
  /** the commit status reported by Gitwerk's local checks (context `gitwerk/local`), if any */
  local?: { state: 'success' | 'failure' | 'pending' | 'error'; description: string } | null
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
  /** the repository's default branch (main), for new pull requests */
  defaultBranch: string | null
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
  signing: SigningConfig
  tools: ToolSettings
  language: Language
  /** rerere.enabled in the global git config */
  rerere: boolean
  updateChannel: UpdateChannel
  /** version of the running app */
  version: string
}

export interface DiffOptions {
  context?: number
  ignoreWhitespace?: boolean
}

/** A commit as the merge cockpit shows it next to a conflict block. */
export interface CommitRef {
  hash: string
  short: string
  author: string
  /** ms since epoch */
  date: number
  subject: string
  /** pull request number mentioned in the subject */
  pr: number | null
  /** the rest of the commit message, if any (conflict context only) */
  body?: string
}

/** Who changed the lines of each conflict block of a file, per side (only commits after the merge base). */
export interface ConflictContext {
  blocks: {
    ours: CommitRef[]
    theirs: CommitRef[]
    /** a side that deleted the lines has nothing to blame: its commits are those that touched the file */
    oursFile?: boolean
    theirsFile?: boolean
    /** the block's text in the merge base ("" = nothing there), null if unknown */
    base: string | null
    kind: ConflictKind | null
  }[]
}

/** What the merge cockpit shows while a merge, rebase, cherry-pick or revert is running. */
export interface MergeOverview {
  operation: Operation
  /** rebase only: commit `current` of `total` is being replayed */
  step: { current: number; total: number; hash: string; subject: string } | null
  files: { path: string; blocks: number; trivial: number; lockfile: boolean; reused: boolean }[]
  /** git rerere is on for this repository: resolutions are recorded and replayed */
  rerere: boolean
  /** the command that checks the project once all conflicts are solved (gitwerk.mergeCheck or detected), or null */
  check: string | null
}

/** Result of running the project check after resolving conflicts. */
export interface MergeCheckResult {
  ok: boolean
  command: string
  /** the last lines of output */
  output: string
}

export interface ConflictStages {
  content: string
  base: string | null
  ours: string | null
  theirs: string | null
}

export interface SnapshotEntry {
  id: string
  timestamp: number
  action: string
  branch: string | null
  head: string
  /** Tree/commit SHA created by `git stash create` (if working tree had changes) */
  stashSha: string | null
  dirty: boolean
}

export interface StackBranch {
  name: string
  parent: string
  ahead: number
  behindParent: number
  needsRestack: boolean
  current: boolean
}

export interface BranchStack {
  base: string
  branches: StackBranch[]
}

export interface PullFile {
  filename: string
  status: string
  additions: number
  deletions: number
  patch: string
}

export interface PullComment {
  id: number
  author: string
  body: string
  path: string | null
  line: number | null
  createdAt: string
  url: string
}

export interface PullReviewEntry {
  author: string
  state: string
  body: string
  submittedAt: string
}

export interface PullDetails {
  pull: PullRequest
  body: string
  headSha: string
  mergeable: boolean | null
  files: PullFile[]
  comments: PullComment[]
  reviews: PullReviewEntry[]
}

export interface FailedCheck {
  name: string
  conclusion: string
  url: string
  summary: string
  log: string
}

export interface GitApi {
  openDialog(): Promise<Result<RepoInfo | null>>
  initDialog(): Promise<Result<RepoInfo | null>>
  open(path: string): Promise<Result<RepoInfo>>
  clone(url: string): Promise<Result<RepoInfo | null>>
  recent(): Promise<Result<string[]>>
  /** branch, changes and last commit of each recent repository, for the start page */
  recentInfo(): Promise<Result<RepoSummary[]>>
  current(): Promise<Result<RepoInfo | null>>
  close(): Promise<Result<null>>
  status(): Promise<Result<StatusInfo>>
  log(opts: { all: boolean; limit: number }): Promise<Result<Commit[]>>
  searchCode(query: string, regex: boolean, limit?: number): Promise<Result<Commit[]>>
  refs(): Promise<Result<RefsInfo>>
  diff(src: DiffSource, opts?: boolean | DiffOptions): Promise<Result<string>>
  commitDetails(hash: string): Promise<Result<CommitDetails>>
  stage(paths: string[]): Promise<Result<null>>
  unstage(paths: string[]): Promise<Result<null>>
  discard(file: FileChange): Promise<Result<null>>
  commit(message: string, amend: boolean, sign?: boolean): Promise<Result<null>>
  commitPaths(paths: string[], message: string, newBranch?: string): Promise<Result<null>>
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
  mergeInto(source: string, target: string, mode?: MergeMode): Promise<Result<null>>
  rebaseOnto(branch: string, onto: string): Promise<Result<null>>
  /** cherry-picks `hash` onto `target`, switching to it first */
  cherryPickTo(hash: string, target: string): Promise<Result<null>>
  reflog(): Promise<Result<ReflogInfo>>
  abortOperation(): Promise<Result<null>>
  /** `message` replaces the prepared commit message (merge, cherry-pick, revert) */
  continueOperation(message?: string): Promise<Result<null>>
  resolveConflict(path: string, side: 'ours' | 'theirs'): Promise<Result<null>>
  readFile(path: string): Promise<Result<string>>
  conflictStages(path: string): Promise<Result<ConflictStages>>
  mergeOverview(): Promise<Result<MergeOverview>>
  conflictContext(path: string): Promise<Result<ConflictContext>>
  /** runs the project check (MergeOverview.check) in the working tree */
  runMergeCheck(): Promise<Result<MergeCheckResult>>
  /** turns git rerere on or off in the global git config */
  setRerere(on: boolean): Promise<Result<null>>
  /** resolves the blocks that need no decision; all files, or only `paths` */
  applyTrivial(paths?: string[]): Promise<Result<{ blocks: number; files: number }>>
  /** rewrites a conflicted lockfile with its package manager; returns the command that ran */
  regenerateLockfile(path: string): Promise<Result<string>>
  /** `note` says how the file was resolved, for the merge commit message */
  saveResolved(path: string, content: string, note?: string): Promise<Result<null>>
  /** prepared commit message plus how each conflict was resolved; null during a rebase */
  mergeMessage(): Promise<Result<string | null>>
  /** puts the conflict markers back into a file */
  restoreConflict(path: string): Promise<Result<null>>
  applyPatch(patch: string, mode: PatchMode): Promise<Result<null>>
  undo(): Promise<Result<string>>
  snapshots(): Promise<Result<SnapshotEntry[]>>
  createSnapshot(label?: string): Promise<Result<SnapshotEntry>>
  restoreSnapshot(id: string): Promise<Result<string>>
  branchStacks(): Promise<Result<BranchStack[]>>
  restackStack(branches: string[]): Promise<Result<{ restacked: string[]; stoppedAt?: string }>>
  pushStack(branches: string[]): Promise<Result<null>>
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
  worktreeStatus(): Promise<Result<WorktreeStatus[]>>
  openWorktreeIn(path: string, where: 'editor' | 'terminal'): Promise<Result<null>>
  whatsNew(): Promise<Result<WhatsNew | null>>
  markSeen(): Promise<Result<null>>
  submodules(): Promise<Result<Submodule[]>>
  updateSubmodules(): Promise<Result<null>>
  aiSplit(): Promise<Result<AiSplitResult>>
  applySplit(commits: SplitCommit[]): Promise<Result<null>>
  aiResolveConflict(path: string): Promise<Result<AiTextResult>>
  aiResolveConflictBlock(path: string, ours: string, theirs: string, base: string | null): Promise<Result<AiTextResult>>
  aiSummarize(spec: SummarySpec): Promise<Result<AiTextResult>>
  aiDiagnoseCi(logs: string): Promise<Result<AiTextResult>>
  github(): Promise<Result<GitHubInfo | null>>
  githubChecks(sha: string): Promise<Result<ChecksInfo | null>>
  pullDetails(number: number): Promise<Result<PullDetails>>
  addPullComment(number: number, body: string, opts?: { path?: string; line?: number; commitId?: string }): Promise<Result<PullComment>>
  submitPullReview(number: number, event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT', body: string): Promise<Result<null>>
  updatePullBase(number: number, base: string): Promise<Result<null>>
  failedChecks(sha: string): Promise<Result<FailedCheck[]>>
  setGithubToken(token: string): Promise<Result<null>>
  openUrl(url: string): Promise<Result<null>>
  appSettings(): Promise<Result<AppSettings>>
  /** the app's appearance for native parts of the window (macOS vibrancy, scroll bars, dialogs) */
  setAppearance(mode: 'system' | 'light' | 'dark'): Promise<Result<null>>
  setZoom(value: number): Promise<Result<null>>
  /** writes user.name / user.email to the global git config */
  setGitIdentity(name: string, email: string): Promise<Result<null>>
  pull(mode?: PullMode): Promise<Result<null>>
  /** force: --force-with-lease */
  push(force?: boolean): Promise<Result<null>>
  pushTags(name: string | null): Promise<Result<null>>
  deleteRemoteTag(name: string): Promise<Result<null>>
  deleteRemoteBranch(name: string): Promise<Result<null>>
  openInEditor(path?: string): Promise<Result<null>>
  openTerminal(): Promise<Result<null>>
  showInFolder(path?: string): Promise<Result<null>>
  setTools(t: ToolSettings): Promise<Result<null>>
  ignore(pattern: string): Promise<Result<null>>
  bisectStart(bad: string, good?: string): Promise<Result<null>>
  bisectMark(what: 'good' | 'bad' | 'skip', hash?: string): Promise<Result<null>>
  bisectReset(): Promise<Result<null>>
  pickaxe(term: string, mode: PickaxeMode, all: boolean): Promise<Result<Commit[]>>
  imagePair(src: DiffSource): Promise<Result<ImagePair>>
  signatures(hashes: string[]): Promise<Result<Record<string, string>>>
  signer(hash: string): Promise<Result<{ status: string; signer: string; key: string }>>
  setSigning(c: SigningConfig): Promise<Result<null>>
  cherryPickMany(hashes: string[]): Promise<Result<null>>
  revertMany(hashes: string[]): Promise<Result<null>>
  rangeFiles(from: string, to: string): Promise<Result<FileChange[]>>
  sortCommits(hashes: string[]): Promise<Result<string[]>>
  aiReview(kind: 'staged' | 'unpushed'): Promise<Result<AiReviewResult>>
  aiExplain(spec: ExplainSpec): Promise<Result<AiTextResult>>
  createPullRequest(pr: NewPullRequest): Promise<Result<PullRequest>>
  lfs(): Promise<Result<LfsInfo | null>>
  lfsTrack(pattern: string): Promise<Result<null>>
  lfsPull(): Promise<Result<null>>
  setLanguage(lang: Language): Promise<Result<null>>
  setUpdateChannel(channel: UpdateChannel): Promise<Result<null>>
  checkForUpdates(): Promise<Result<UpdateCheck>>
  stash(message: string, opts?: { paths?: string[]; stagedOnly?: boolean }): Promise<Result<null>>
  stashApply(index: number, pop: boolean): Promise<Result<null>>
  stashDrop(index: number): Promise<Result<null>>
  stashDetails(index: number): Promise<Result<StashDetails>>
  stashBranch(index: number, name: string): Promise<Result<null>>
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
  /** convention and commit.template for the commit box */
  commitRules(): Promise<Result<CommitRules>>
  /**
   * Would this operation conflict? merge: `source` into `target`; rebase: `target` onto `source`;
   * cherry-pick: commit `source` onto `target`. `target` defaults to the current branch (HEAD). null if Git is too old (< 2.38) or the check failed.
   */
  conflictPreview(op: ConflictPreviewOp, source: string, target?: string): Promise<Result<ConflictPreview | null>>
  exportPatchDialog(hash: string): Promise<Result<string | null>>
  applyPatchFileDialog(asCommit: boolean): Promise<Result<string | null>>
  /** cancelLabel defaults to „Abbrechen“; pass another one when okLabel itself means abort. */
  confirm(message: string, detail: string, okLabel: string, cancelLabel?: string): Promise<boolean>
  onChanged(cb: () => void): () => void
  onProgress(cb: (p: RemoteProgress) => void): () => void
  onCommand(cb: (name: string) => void): () => void
  /** a Claude Code /ship run changed (any repository) */
  onShip(cb: (s: ShipState) => void): () => void
  /** starts `claude -p "/ship"` (or /steward, the CI fix) in the current repository */
  shipStart(command?: ShipCommand): Promise<Result<ShipState>>
  /** continues the last run with `claude -p --resume`, optionally with a message to Claude */
  shipResume(message?: string): Promise<Result<ShipState>>
  /** opens the terminal with `claude --resume <session>` in the repository folder */
  shipResumeInTerminal(): Promise<Result<null>>
  shipStop(): Promise<Result<null>>
  /** the last /ship run of the current repository, if any */
  shipState(): Promise<Result<ShipState | null>>
  /** a local checks run changed (any repository) */
  onLocalChecks(cb: (r: LocalChecksRun) => void): () => void
  /** `.gitwerk/checks.json`, the suggestion from the workflows and the last run */
  localChecksInfo(): Promise<Result<LocalChecksInfo>>
  /** writes `.gitwerk/checks.json` */
  saveLocalChecks(checks: LocalCheck[]): Promise<Result<LocalChecksInfo>>
  /** runs the checks one after another in a temporary worktree at HEAD (or `rev`) */
  localChecksStart(rev?: string): Promise<Result<LocalChecksRun>>
  localChecksStop(): Promise<Result<null>>
  platform: string
  /** file system path of a dropped file or folder ("" if it has none) */
  pathOf(file: File): string
}

/** A recent repository as the start page shows it; `missing` if the folder is gone or no longer a repository. */
export interface RepoSummary {
  path: string
  name: string
  missing: boolean
  branch: string | null
  detached: boolean
  changes: number
  ahead: number
  behind: number
  subject: string | null
  date: number | null
}
