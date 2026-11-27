import { useState, type FormEvent } from 'react'
import type { AppState, Settings } from '../../../shared/types'
import { bridge } from '../bridge'
import { Modal, Toggle } from './Modal'

export function SettingsPanel(props: { state: AppState; onClose: () => void; onError: (message: string) => void }) {
  const { state, onClose, onError } = props
  const { settings } = state
  const set = (patch: Partial<Settings>): void => void bridge.settingsSet(patch).catch((e: Error) => onError(e.message))

  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [note, setNote] = useState('')
  const [swapping, setSwapping] = useState(false)

  const changePassword = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setNote('Deriving key…')
    try {
      const ok = await bridge.vaultChangePassword(current, next)
      setNote(ok ? 'Master password changed.' : 'Current password is wrong.')
      if (ok) {
        setCurrent('')
        setNext('')
      }
    } catch (err) {
      setNote((err as Error).message)
    }
  }

  return (
    <Modal title="Settings" onClose={onClose}>
      <div className="settings">
        <h3>Kill switch</h3>
        <div className="row">
          <div>
            <strong>Block traffic outside the tunnel</strong>
            <p>
              Armed when you connect. If the tunnel drops, nothing leaves this machine until you reconnect or release
              it. Disconnecting yourself lifts the block.
            </p>
          </div>
          <Toggle on={settings.killSwitch} onChange={(on) => set({ killSwitch: on })} label="Kill switch" />
        </div>
        <div className="row">
          <div>
            <strong>Keep the local network reachable</strong>
            <p>Printers, NAS and other devices on your LAN stay available while the kill switch is armed.</p>
          </div>
          <Toggle on={settings.allowLan} onChange={(on) => set({ allowLan: on })} label="Allow local network" />
        </div>

        <h3>WireGuard</h3>
        <div className="row">
          <div>
            <strong>Open betterwg when WireGuard is started</strong>
            <p>
              On by default. WireGuard&rsquo;s program is replaced with a launcher for betterwg and the original is kept
              next to it. WireGuard&rsquo;s own window, tray icon and automatic updates are switched off. Turning this off
              puts everything back.
            </p>
          </div>
          <Toggle
            on={state.env.takeover === 'active'}
            disabled={swapping || !state.env.elevated}
            onChange={(on) => {
              setSwapping(true)
              void bridge
                .takeoverSet(on)
                .catch((e: Error) => onError(e.message))
                .finally(() => setSwapping(false))
            }}
            label="Open betterwg when WireGuard is started"
          />
        </div>

        <h3>Vault</h3>
        <div className="row">
          <div>
            <strong>Lock when idle</strong>
            <p>Running tunnels stay up; connecting and editing need the master password again.</p>
          </div>
          <select value={settings.autoLockMinutes} onChange={(e) => set({ autoLockMinutes: Number(e.target.value) })}>
            <option value={5}>After 5 minutes</option>
            <option value={15}>After 15 minutes</option>
            <option value={60}>After 1 hour</option>
            <option value={0}>Never</option>
          </select>
        </div>
        <form className="password-change" onSubmit={changePassword}>
          <label className="field">
            <span>Current master password</span>
            <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </label>
          <label className="field">
            <span>New master password</span>
            <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          </label>
          <button className="btn" disabled={!current || next.length < 8}>
            Change
          </button>
        </form>
        <div className="form-note" role="status">
          {note}
        </div>

        <footer>
          betterwg {state.env.version} · WireGuard {state.env.wireguardInstalled ? 'detected' : 'not found'} ·{' '}
          {state.env.elevated ? 'running as administrator' : 'not elevated'}
        </footer>
      </div>
    </Modal>
  )
}
