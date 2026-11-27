import { useState, type FormEvent } from 'react'
import type { AppState } from '../../../shared/types'
import { bridge } from '../bridge'
import { Icon } from './Icon'

/** Shown instead of the app while the vault is missing or locked. */
export function Gate({ state }: { state: AppState }) {
  const creating = !state.vault.exists
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const running = [...state.tunnels.filter((t) => t.state === 'up').map((t) => t.name), ...state.external.map((t) => t.name)]

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setError('')
    if (creating && password.length < 8) return setError('Use at least 8 characters.')
    if (creating && password !== repeat) return setError('The two passwords do not match.')
    setBusy(true)
    try {
      if (creating) await bridge.vaultCreate(password)
      else if (!(await bridge.vaultUnlock(password))) {
        setError('Wrong master password.')
        setPassword('')
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="gate">
      <div className="gate-ring" aria-hidden="true" />
      <form className="gate-card" onSubmit={submit}>
        <div className="gate-mark">
          <Icon name={creating ? 'key' : 'lock'} size={22} />
        </div>
        <h1>{creating ? 'Create your vault' : 'Vault locked'}</h1>
        <p>
          {creating
            ? 'Private keys are encrypted with a master password before they touch the disk. There is no recovery if you lose it.'
            : 'Enter your master password to connect, edit or export tunnels.'}
        </p>
        <label className="field">
          <span>Master password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
            autoComplete={creating ? 'new-password' : 'current-password'}
          />
        </label>
        {creating && (
          <label className="field">
            <span>Repeat</span>
            <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" />
          </label>
        )}
        <div className="gate-error" role="alert">
          {error}
        </div>
        <button className="btn primary wide" disabled={busy || !password}>
          {busy ? 'Deriving key…' : creating ? 'Create vault' : 'Unlock'}
        </button>
      </form>
      {running.length > 0 && (
        <div className="gate-foot">
          <i className="dot up" /> {running.join(', ')} still running
        </div>
      )}
    </main>
  )
}
