import type { GitApi } from './types'

/** Methods of GitApi that are carried out in the Bun process. */
export type GitMethod = Exclude<keyof GitApi, 'onChanged' | 'platform'>

/** RPC contract between the Bun main process and the webview. */
export type GitwerkRPC = {
  bun: {
    requests: {
      invoke: { params: { method: GitMethod; args: unknown[] }; response: unknown }
    }
    messages: {}
  }
  webview: {
    requests: {}
    messages: {
      repoChanged: {}
      /** from the Darstellung menu */
      setTheme: { mode: 'system' | 'light' | 'dark' }
    }
  }
}
