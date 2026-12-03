import Electrobun, { Electroview } from 'electrobun/view'
import type { GitApi } from '../../shared/types'
import type { GitMethod, GitwerkRPC } from '../../shared/rpc'
import { setTheme } from './theme.svelte'

const listeners = new Set<() => void>()

const rpc = Electroview.defineRPC<GitwerkRPC>({
  // Clone, fetch and push can take a while; dialogs wait for the user.
  maxRequestTime: 15 * 60 * 1000,
  handlers: {
    requests: {},
    messages: {
      repoChanged: () => listeners.forEach((l) => l()),
      setTheme: ({ mode }) => setTheme(mode),
    },
  },
})

const view = new Electrobun.Electroview({ rpc })

const call =
  (method: GitMethod) =>
  (...args: unknown[]): Promise<any> =>
    view.rpc!.request.invoke({ method, args }) as Promise<any>

/** The bridge to the Bun main process, with the same shape the UI used under Electron. */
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
  onChanged(cb) {
    listeners.add(cb)
    return () => listeners.delete(cb)
  },
  platform: /Mac/i.test(navigator.platform || navigator.userAgent) ? 'darwin' : /Win/i.test(navigator.platform) ? 'win32' : 'linux',
}
