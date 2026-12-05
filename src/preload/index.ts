import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { CHANNEL, type Bridge, type ThemeMode } from '../shared/rpc'
import type { LocalChecksRun, RemoteProgress, ShipState } from '../shared/types'

/** Subscribes to a main → renderer channel; returns the unsubscribe function. */
function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const bridge: Bridge = {
  invoke: (method, args) => ipcRenderer.invoke(CHANNEL.invoke, method, args),
  onChanged: (cb) => on(CHANNEL.changed, () => cb()),
  onTheme: (cb) => on<[ThemeMode]>(CHANNEL.theme, (mode) => cb(mode)),
  onProgress: (cb) => on<[RemoteProgress]>(CHANNEL.progress, (p) => cb(p)),
  onCommand: (cb) => on<[string]>(CHANNEL.command, (name) => cb(String(name))),
  onShip: (cb) => on<[ShipState]>(CHANNEL.ship, (s) => cb(s)),
  onLocalChecks: (cb) => on<[LocalChecksRun]>(CHANNEL.localChecks, (r) => cb(r)),
  platform: process.platform,
  pathOf: (file) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
}

contextBridge.exposeInMainWorld('gitwerk', bridge)
