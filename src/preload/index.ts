import { contextBridge, ipcRenderer } from 'electron'
import type { AppState, Bridge } from '../shared/types'

const call =
  (channel: string) =>
  async (...args: unknown[]) => {
    const r = (await ipcRenderer.invoke(channel, ...args)) as { ok: boolean; value?: unknown; error?: string }
    if (!r.ok) throw new Error(r.error)
    return r.value as never
  }

const bridge: Bridge = {
  getState: call('state'),
  onState(cb) {
    const listener = (_: unknown, state: AppState): void => cb(state)
    ipcRenderer.on('state', listener)
    return () => ipcRenderer.off('state', listener)
  },
  activity: () => ipcRenderer.send('activity'),

  vaultCreate: call('vault:create'),
  vaultUnlock: call('vault:unlock'),
  vaultLock: call('vault:lock'),
  vaultChangePassword: call('vault:changePassword'),

  tunnelSave: call('tunnel:save'),
  tunnelRemove: call('tunnel:remove'),
  tunnelConf: call('tunnel:conf'),
  tunnelImport: call('tunnel:import'),
  tunnelExport: call('tunnel:export'),
  tunnelConnect: call('tunnel:connect'),
  tunnelDisconnect: call('tunnel:disconnect'),
  tunnelSetAutostart: call('tunnel:autostart'),

  generateKeypair: call('keys:generate'),
  settingsSet: call('settings:set'),
  killSwitchRelease: call('killswitch:release'),
  takeoverSet: call('takeover:set'),
  relaunchElevated: call('app:relaunchElevated'),

  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowMaximize: () => ipcRenderer.send('window:maximize'),
  windowClose: () => ipcRenderer.send('window:close')
}

contextBridge.exposeInMainWorld('betterwg', bridge)
