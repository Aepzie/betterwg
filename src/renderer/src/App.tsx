import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import type { AppState, TunnelView } from '../../shared/types'
import { bridge } from './bridge'
import { Dashboard } from './components/Dashboard'
import { Editor } from './components/Editor'
import { Gate } from './components/Gate'
import { Icon } from './components/Icon'
import { SettingsPanel } from './components/SettingsPanel'
import { bytes, host } from './format'
import { useTelemetry } from './useTelemetry'

interface Toast {
  id: number
  text: string
  kind: 'error' | 'info'
}

function TitleBar({ demo }: { demo?: boolean }) {
  return (
    <header className="titlebar">
      <div className="brand">
        better<b>wg</b>
        {demo && <span className="chip">demo</span>}
      </div>
      <div className="window-controls">
        <button onClick={bridge.windowMinimize} aria-label="Minimize">
          <Icon name="minimize" size={14} />
        </button>
        <button onClick={bridge.windowMaximize} aria-label="Maximize">
          <Icon name="maximize" size={14} />
        </button>
        <button className="close" onClick={bridge.windowClose} aria-label="Close">
          <Icon name="close" size={14} />
        </button>
      </div>
    </header>
  )
}

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<TunnelView | 'new' | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [dragging, setDragging] = useState(false)
  const samplesFor = useTelemetry(state)
  const toastId = useRef(0)

  const toast = useCallback((text: string, kind: Toast['kind'] = 'error') => {
    const id = ++toastId.current
    setToasts((t) => [...t, { id, text, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000)
  }, [])
  const fail = useCallback((message: string) => toast(message), [toast])

  useEffect(() => {
    void bridge.getState().then(setState)
    return bridge.onState(setState)
  }, [])

  // Keeps the vault's idle timer from firing while the app is in use.
  useEffect(() => {
    let last = 0
    const ping = (): void => {
      if (Date.now() - last < 10_000) return
      last = Date.now()
      bridge.activity()
    }
    window.addEventListener('pointerdown', ping)
    window.addEventListener('keydown', ping)
    return () => {
      window.removeEventListener('pointerdown', ping)
      window.removeEventListener('keydown', ping)
    }
  }, [])

  const tunnels = state?.tunnels ?? []
  const current = tunnels.find((t) => t.id === selected) ?? tunnels.find((t) => t.state !== 'down') ?? tunnels[0]
  const anyUp = tunnels.some((t) => t.state === 'up')
  const busy = tunnels.some((t) => t.state === 'connecting' || t.state === 'disconnecting')
  const mood = !state ? 'down' : busy ? 'busy' : anyUp ? 'up' : state.killSwitch.active ? 'blocked' : 'down'
  useEffect(() => {
    document.body.dataset.mood = mood
  }, [mood])

  if (!state) return <TitleBar />
  if (!state.vault.exists || !state.vault.unlocked) {
    return (
      <>
        <TitleBar demo={state.env.demo} />
        <Gate state={state} />
      </>
    )
  }

  const ready = state.env.wireguardInstalled && state.env.elevated
  const run = (p: Promise<unknown>): void => void p.catch((e: Error) => fail(e.message))

  const onDrop = async (e: DragEvent): Promise<void> => {
    e.preventDefault()
    setDragging(false)
    let added = 0
    for (const file of Array.from(e.dataTransfer.files)) {
      if (!/\.conf$/i.test(file.name)) continue
      const name = file.name.replace(/\.conf$/i, '').replace(/[^a-zA-Z0-9_=+.-]/g, '-').slice(0, 32)
      try {
        setSelected(await bridge.tunnelSave({ name, conf: await file.text() }))
        added++
      } catch (err) {
        fail(`${file.name}: ${(err as Error).message}`)
      }
    }
    if (added) toast(`${added} tunnel${added > 1 ? 's' : ''} imported, keys sealed in the vault.`, 'info')
  }

  const importFiles = (): void =>
    void bridge
      .tunnelImport()
      .then((n) => n && toast(`${n} tunnel${n > 1 ? 's' : ''} imported, keys sealed in the vault.`, 'info'))
      .catch((e: Error) => fail(e.message))

  return (
    <div
      className="shell"
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e) => void onDrop(e)}
    >
      <TitleBar demo={state.env.demo} />

      <nav className="rail">
        <div className="rail-head">
          <span className="label">Tunnels</span>
          <span className="count">{tunnels.length}</span>
        </div>
        <ul className="tunnel-list">
          {tunnels.map((t) => {
            const rate = samplesFor(t.name).at(-1)
            const [n, unit] = bytes(rate ? rate.rx + rate.tx : 0)
            return (
              <li key={t.id}>
                <button className="tunnel" aria-current={t.id === current?.id} onClick={() => setSelected(t.id)}>
                  <i className={`dot ${t.state}`} />
                  <span className="tunnel-text">
                    <span className="tunnel-name">{t.name}</span>
                    <span className="tunnel-sub">{host(t.peers[0]?.endpoint)}</span>
                  </span>
                  {t.state === 'up' && (
                    <span className="tunnel-rate">
                      {n} {unit}/s
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>

        {state.external.length > 0 && (
          <>
            <div className="rail-head">
              <span className="label">Started elsewhere</span>
            </div>
            <ul className="tunnel-list">
              {state.external.map((t) => (
                <li key={t.name} className="tunnel external">
                  <i className="dot up" />
                  <span className="tunnel-text">
                    <span className="tunnel-name">{t.name}</span>
                    <span className="tunnel-sub">{host(t.stats.endpoint)}</span>
                  </span>
                  <button className="btn ghost icon" title="Stop this tunnel" onClick={() => run(bridge.tunnelDisconnect(t.name))}>
                    <Icon name="power" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}

        <div className="rail-add">
          <button className="btn" onClick={() => setEditing('new')}>
            <Icon name="plus" /> New
          </button>
          <button className="btn" onClick={importFiles}>
            <Icon name="import" /> Import
          </button>
        </div>

        <div className="rail-foot">
          <button className="btn ghost" onClick={() => void bridge.vaultLock()} title="Lock the vault now">
            <Icon name="unlock" /> Vault open
          </button>
          <button className="btn ghost icon" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <Icon name="sliders" />
          </button>
        </div>
      </nav>

      <main className="main">
        {!state.env.wireguardInstalled && (
          <div className="banner">
            <Icon name="alert" />
            <span>
              WireGuard for Windows was not found. betterwg drives the official client, so install it from wireguard.com
              first.
            </span>
          </div>
        )}
        {state.env.wireguardInstalled && !state.env.elevated && (
          <div className="banner">
            <Icon name="alert" />
            <span>Tunnels and firewall rules need administrator rights. You can still manage configs.</span>
            <button className="btn" onClick={() => run(bridge.relaunchElevated())}>
              Restart as administrator
            </button>
          </div>
        )}

        {state.settings.takeover && state.env.takeoverError && (
          <div className="banner">
            <Icon name="alert" />
            <span>
              betterwg could not put itself in front of WireGuard, so starting WireGuard still opens its own window.{' '}
              {state.env.takeoverError}
            </span>
            <button className="btn" onClick={() => run(bridge.takeoverSet(true))}>
              Try again
            </button>
          </div>
        )}

        {current ? (
          <Dashboard
            key={current.id}
            state={state}
            tunnel={current}
            samples={samplesFor(current.name)}
            ready={ready}
            onEdit={() => setEditing(current)}
            onError={fail}
          />
        ) : (
          <div className="empty">
            <div className="gate-ring" aria-hidden="true" />
            <h1>No tunnels yet</h1>
            <p>Drop a WireGuard .conf anywhere in this window, import one, or write a new tunnel from scratch.</p>
            <div className="empty-actions">
              <button className="btn primary" onClick={importFiles}>
                <Icon name="import" /> Import .conf
              </button>
              <button className="btn" onClick={() => setEditing('new')}>
                <Icon name="plus" /> New tunnel
              </button>
            </div>
          </div>
        )}
      </main>

      {dragging && <div className="dropzone">Drop to import. Keys go straight into the vault.</div>}
      {editing && (
        <Editor
          tunnel={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            setSelected(id)
            setEditing(null)
          }}
        />
      )}
      {settingsOpen && <SettingsPanel state={state} onClose={() => setSettingsOpen(false)} onError={fail} />}

      <div className="toasts" role="status">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  )
}
