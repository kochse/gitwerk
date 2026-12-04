import type { GitApi } from '../../shared/types'
import type { Bridge, GitMethod } from '../../shared/rpc'
import { setTheme } from './theme.svelte'

/** Set by the preload script (src/preload/index.ts). */
const bridge = (window as unknown as { gitwerk: Bridge }).gitwerk

// the Darstellung menu in the main process picks the theme
bridge.onTheme((mode) => setTheme(mode))

const call =
  (method: GitMethod) =>
  (...args: unknown[]): Promise<any> =>
    bridge.invoke(method, args)

/** The bridge to the Electron main process. */
export const api: GitApi = {
  openDialog: call('openDialog'),
  open: call('open'),
  clone: call('clone'),
  recent: call('recent'),
  current: call('current'),
  close: call('close'),
  status: call('status'),
  log: call('log'),
  refs: call('refs'),
  diff: call('diff'),
  commitDetails: call('commitDetails'),
  stage: call('stage'),
  unstage: call('unstage'),
  discard: call('discard'),
  commit: call('commit'),
  lastMessage: call('lastMessage'),
  checkout: call('checkout'),
  createBranch: call('createBranch'),
  deleteBranch: call('deleteBranch'),
  merge: call('merge'),
  fetch: call('fetch'),
  pull: call('pull'),
  push: call('push'),
  stash: call('stash'),
  stashApply: call('stashApply'),
  stashDrop: call('stashDrop'),
  renameBranch: call('renameBranch'),
  checkoutCommit: call('checkoutCommit'),
  createTag: call('createTag'),
  deleteTag: call('deleteTag'),
  cherryPick: call('cherryPick'),
  revert: call('revert'),
  reset: call('reset'),
  rebase: call('rebase'),
  mergeInto: call('mergeInto'),
  rebaseOnto: call('rebaseOnto'),
  cherryPickTo: call('cherryPickTo'),
  reflog: call('reflog'),
  abortOperation: call('abortOperation'),
  continueOperation: call('continueOperation'),
  resolveConflict: call('resolveConflict'),
  readFile: call('readFile'),
  saveResolved: call('saveResolved'),
  applyPatch: call('applyPatch'),
  undo: call('undo'),
  aiCommitMessage: call('aiCommitMessage'),
  setAiKey: call('setAiKey'),
  copy: call('copy'),
  confirm: call('confirm'),
  cancelRemote: call('cancelRemote'),
  tabs: call('tabs'),
  closeTab: call('closeTab'),
  fileLog: call('fileLog'),
  blame: call('blame'),
  rebasePlan: call('rebasePlan'),
  interactiveRebase: call('interactiveRebase'),
  worktrees: call('worktrees'),
  addWorktree: call('addWorktree'),
  removeWorktree: call('removeWorktree'),
  submodules: call('submodules'),
  updateSubmodules: call('updateSubmodules'),
  aiSplit: call('aiSplit'),
  applySplit: call('applySplit'),
  aiResolveConflict: call('aiResolveConflict'),
  aiSummarize: call('aiSummarize'),
  github: call('github'),
  githubChecks: call('githubChecks'),
  setGithubToken: call('setGithubToken'),
  openUrl: call('openUrl'),
  appSettings: call('appSettings'),
  setZoom: call('setZoom'),
  setGitIdentity: call('setGitIdentity'),
  onProgress: (cb) => bridge.onProgress(cb),
  onCommand: (cb) => bridge.onCommand(cb),
  onChanged: (cb) => bridge.onChanged(cb),
  platform: bridge.platform,
}
