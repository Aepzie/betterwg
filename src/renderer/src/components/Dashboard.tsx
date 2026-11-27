import { useEffect, useState } from 'react'
import type { AppState, TunnelView } from '../../../shared/types'
import { bridge } from '../bridge'
import { ago, bytes, host, shortKey } from '../format'
import type { Sample } from '../useTelemetry'
import { Dial } from './Dial'
import { Icon } from './Icon'
import { Toggle } from './Modal'
import { Scope } from './Scope'

function Amount({ value, per }: { value: number; per?: boolean }) {
  const [n, unit] = bytes(value)
  return (
    <>
      {n}
      <small>
        {unit}
        {per ? '/s' : ''}
      </small>
    </>
  )
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="tile">
      <span className="label">{label}</span>
      <div className="tile-value">{children}</div>
    </div>
  )
}

function KillSwitch({ state, up, run }: { state: AppState; up: boolean; run: (p: Promise<unknown>) => void }) {
  const enabled = state.settings.killSwitch
  const active = state.killSwitch.active
  const holding = active && !up
  const mode = holding ? 'holding' : active ? 'armed' : enabled ? 'standby' : 'off'
  const text = {
    holding: 'Tunnel is down. All traffic is blocked.',
    armed: 'Only tunnel traffic can leave this machine.',
    standby: 'Arms the moment you connect.',
    off: 'If the tunnel drops, traffic falls back to your normal connection.'
  }[mode]

  return (
    <section className="panel ks" data-mode={mode}>
      <div className="ks-icon">
        <Icon name="shield" size={20} />
      </div>
      <div className="ks-body">
        <div className="ks-title">
          Kill switch <span className="chip">{mode}</span>
        </div>
        <p>{text}</p>
      </div>
      {holding && (
        <button className="btn danger" onClick={() => run(bridge.killSwitchRelease())}>
          Release
        </button>
      )}
      <Toggle on={enabled} onChange={(on) => run(bridge.settingsSet({ killSwitch: on }))} label="Kill switch" />
    </section>
  )
}

function Autostart({ tunnel, run }: { tunnel: TunnelView; run: (p: Promise<unknown>) => void }) {
  const on = tunnel.autostart
  const stored = on && tunnel.state === 'up'
  return (
    <section className="panel ks" data-mode={stored ? 'armed' : 'off'}>
      <div className="ks-icon">
        <Icon name="cycle" size={20} />
      </div>
      <div className="ks-body">
        <div className="ks-title">
          Reconnect on boot <span className="chip">{stored ? 'key on disk' : on ? 'on' : 'off'}</span>
        </div>
        <p>
          {on
            ? 'Still connected at shutdown, back at startup. While connected, the key is kept on disk for SYSTEM and Administrators.'
            : 'After a restart you connect again yourself. The key stays in the vault.'}
        </p>
      </div>
      <Toggle
        on={on}
        onChange={(next) => run(bridge.tunnelSetAutostart(tunnel.id, next))}
        label="Reconnect on boot"
        disabled={tunnel.state === 'connecting' || tunnel.state === 'disconnecting'}
      />
    </section>
  )
}

export function Dashboard(props: {
  state: AppState
  tunnel: TunnelView
  samples: Sample[]
  ready: boolean
  onEdit: () => void
  onError: (message: string) => void
}) {
  const { state, tunnel, samples, ready, onEdit, onError } = props
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => setConfirmDelete(false), [tunnel.id])

  const run = (p: Promise<unknown>): void => void p.catch((e: Error) => onError(e.message))
  const up = tunnel.state === 'up'
  const anyUp = state.tunnels.some((t) => t.state === 'up')
  const blocked = state.killSwitch.active && !anyUp
  const rate = samples.at(-1) ?? { rx: 0, tx: 0 }
  const stats = tunnel.stats
  const peer = tunnel.peers[0]

  const word = {
    down: blocked ? 'Blocked' : 'Offline',
    connecting: 'Connecting',
    disconnecting: 'Stopping',
    up: stats?.latestHandshake ? 'Live' : 'Waiting for handshake'
  }[tunnel.state]
  const sub =
    tunnel.state === 'up'
      ? stats?.latestHandshake
        ? `last handshake ${ago(stats.latestHandshake)}`
        : 'no reply from the peer yet'
      : tunnel.state === 'down'
        ? blocked
          ? 'kill switch is holding'
          : 'press to connect'
        : 'talking to WireGuard'

  const toggle = (): void => run(up ? bridge.tunnelDisconnect(tunnel.name) : bridge.tunnelConnect(tunnel.id))

  return (
    <div className="dash">
      <header className="dash-head">
        <div>
          <div className="eyebrow">
            {tunnel.fullTunnel ? 'Full tunnel' : 'Split tunnel'} · {host(peer?.endpoint)}
          </div>
          <h1>{tunnel.name}</h1>
        </div>
        <div className="dash-actions">
          <button className="btn ghost" onClick={onEdit} disabled={tunnel.state !== 'down'}>
            <Icon name="edit" /> Edit
          </button>
          <button className="btn ghost" onClick={() => run(bridge.tunnelExport(tunnel.id))}>
            <Icon name="export" /> Export
          </button>
          {confirmDelete ? (
            <button className="btn danger" onClick={() => run(bridge.tunnelRemove(tunnel.id))} onBlur={() => setConfirmDelete(false)}>
              Delete for good
            </button>
          ) : (
            <button className="btn ghost" onClick={() => setConfirmDelete(true)} disabled={tunnel.state !== 'down'}>
              <Icon name="trash" /> Delete
            </button>
          )}
        </div>
      </header>

      <div className="dash-grid">
        <section className="panel core" data-state={tunnel.state} data-blocked={blocked}>
          <Dial state={tunnel.state} rate={rate.rx + rate.tx} blocked={blocked} disabled={!ready} onToggle={toggle} />
          <div className="core-word">{word}</div>
          <div className="core-sub">{sub}</div>
        </section>

        <div className="stack">
          <section className="panel flow">
            <div className="rates">
              <div className="rate down">
                <span className="label">Down</span>
                <div className="rate-value">
                  <Amount value={rate.rx} per />
                </div>
              </div>
              <div className="rate up">
                <span className="label">Up</span>
                <div className="rate-value">
                  <Amount value={rate.tx} per />
                </div>
              </div>
            </div>
            <Scope samples={samples} />
          </section>
          <KillSwitch state={state} up={anyUp} run={run} />
          <Autostart tunnel={tunnel} run={run} />
        </div>
      </div>

      <section className="tiles">
        <Tile label="Received">{stats ? <Amount value={stats.rx} /> : '—'}</Tile>
        <Tile label="Sent">{stats ? <Amount value={stats.tx} /> : '—'}</Tile>
        <Tile label="Address">{tunnel.addresses[0] ?? '—'}</Tile>
        <Tile label="DNS">{tunnel.dns[0] ?? 'system'}</Tile>
        <Tile label="MTU">{tunnel.mtu ?? 'auto'}</Tile>
      </section>

      <section className="panel peers">
        <div className="peers-head">
          <span className="label">Interface key</span>
          <code title={tunnel.publicKey}>{tunnel.publicKey}</code>
          <span className="vault-note">
            <Icon name="lock" size={13} /> private key in vault
          </span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Peer</th>
              <th>Endpoint</th>
              <th>Allowed IPs</th>
              <th>Keepalive</th>
            </tr>
          </thead>
          <tbody>
            {tunnel.peers.map((p, i) => (
              <tr key={i}>
                <td title={p.publicKey}>
                  {shortKey(p.publicKey)}
                  {p.hasPresharedKey && <span className="chip">psk</span>}
                </td>
                <td>{(up && stats?.endpoint) || p.endpoint || '—'}</td>
                <td>{p.allowedIPs.join(', ') || '—'}</td>
                <td>{p.persistentKeepalive ? `${p.persistentKeepalive}s` : 'off'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
