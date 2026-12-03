import { contextBridge, ipcRenderer } from 'electron'
import type { GitApi } from '../shared/types'

const call = (channel: string) => (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)

const api: GitApi = {
  openDialog: call('repo:openDialog') as GitApi['openDialog'],
  open: call('repo:open') as GitApi['open'],
  clone: call('repo:clone') as GitApi['clone'],
  recent: call('repo:recent') as GitApi['recent'],
  current: call('repo:current') as GitApi['current'],
  close: call('repo:close') as GitApi['close'],
  status: call('git:status') as GitApi['status'],
  log: call('git:log') as GitApi['log'],
  refs: call('git:refs') as GitApi['refs'],
  diff: call('git:diff') as GitApi['diff'],
  commitDetails: call('git:commitDetails') as GitApi['commitDetails'],
  stage: call('git:stage') as GitApi['stage'],
  unstage: call('git:unstage') as GitApi['unstage'],
  discard: call('git:discard') as GitApi['discard'],
  commit: call('git:commit') as GitApi['commit'],
  lastMessage: call('git:lastMessage') as GitApi['lastMessage'],
  checkout: call('git:checkout') as GitApi['checkout'],
  createBranch: call('git:createBranch') as GitApi['createBranch'],
  deleteBranch: call('git:deleteBranch') as GitApi['deleteBranch'],
  merge: call('git:merge') as GitApi['merge'],
  fetch: call('git:fetch') as GitApi['fetch'],
  pull: call('git:pull') as GitApi['pull'],
  push: call('git:push') as GitApi['push'],
  stash: call('git:stash') as GitApi['stash'],
  stashApply: call('git:stashApply') as GitApi['stashApply'],
  stashDrop: call('git:stashDrop') as GitApi['stashDrop'],
  confirm: call('ui:confirm') as GitApi['confirm'],
  onChanged(cb) {
    const listener = () => cb()
    ipcRenderer.on('repo:changed', listener)
    return () => ipcRenderer.removeListener('repo:changed', listener)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('git', api)
