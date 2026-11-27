import type { AppState, Bridge, TunnelView } from '../../shared/types'

/**
 * Simulated backend for `npm run ui`. Nothing here touches WireGuard, the
 * firewall or the disk. Any password of 8+ characters opens the vault.
 */

const key = (seed: string): string => btoa(seed.padEnd(32, '·').slice(0, 32)).slice(0, 43) + '='

const tunnel = (name: string, endpoint: string, address: string, full: boolean): TunnelView => ({
  id: name,
  name,
  publicKey: key(name),
  addresses: [address],
  dns: full ? ['10.64.0.1'] : [],
  mtu: full ? 1420 : undefined,
  peers: [
    {
      publicKey: key(endpoint),
      endpoint,
      allowedIPs: full ? ['0.0.0.0/0', '::/0'] : ['10.20.0.0/16', '192.168.40.0/24'],
      persistentKeepalive: 25,
      hasPresharedKey: full
    }
  ],
  fullTunnel: full,
  autostart: false,
  state: 'down',
  updatedAt: Date.now()
})

export function createDemoBridge(): Bridge {
  const state: AppState = {
    env: { wireguardInstalled: true, elevated: true, version: '0.1.1', takeover: 'active', demo: true },
    vault: { exists: true, unlocked: false },
    settings: { killSwitch: true, allowLan: true, autoLockMinutes: 15, takeover: true },
    killSwitch: { active: false },
    tunnels: [
      tunnel('zurich-01', 'ch-zrh.example.net:51820', '10.66.12.4/32', true),
      tunnel('homelab', '203.0.113.48:51820', '10.20.0.7/24', false),
      tunnel('office-vie', 'vpn.example.org:443', '172.27.3.19/32', true)
    ],
    external: []
  }
  const listeners = new Set<(s: AppState) => void>()
  const push = (): void => listeners.forEach((l) => l(structuredClone(state)))
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
  let phase = 0

  setInterval(() => {
    phase += 0.35
    for (const t of state.tunnels) {
      if (t.state !== 'up' || !t.stats) continue
      const burst = Math.max(0, Math.sin(phase) + Math.sin(phase * 0.37) * 0.8) ** 2
      t.stats.rx += Math.round(40_000 + burst * 2_600_000 * (0.6 + Math.random() * 0.8))
      t.stats.tx += Math.round(9_000 + burst * 310_000 * (0.5 + Math.random()))
      if (Math.random() < 0.02) t.stats.latestHandshake = Math.floor(Date.now() / 1000)
    }
    push()
  }, 1000)

  const find = (id: string): TunnelView => state.tunnels.find((t) => t.id === id || t.name === id)!

  return {
    getState: async () => structuredClone(state),
    onState(cb) {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    activity() {},

    async vaultCreate() {
      state.vault = { exists: true, unlocked: true }
      push()
    },
    async vaultUnlock(password) {
      await wait(450)
      if (password.length < 8) return false
      state.vault.unlocked = true
      push()
      return true
    },
    async vaultLock() {
      state.vault.unlocked = false
      push()
    },
    vaultChangePassword: async () => true,

    async tunnelSave(input) {
      const existing = input.id ? find(input.id) : undefined
      if (existing) existing.name = input.name
      else state.tunnels.push(tunnel(input.name, 'new.example.net:51820', '10.0.0.2/32', true))
      push()
      return input.id ?? input.name
    },
    async tunnelRemove(id) {
      state.tunnels = state.tunnels.filter((t) => t.id !== id)
      push()
    },
    async tunnelConf(id) {
      const t = find(id)
      const p = t.peers[0]
      return [
        '[Interface]',
        'PrivateKey = <vault>',
        `Address = ${t.addresses.join(', ')}`,
        ...(t.dns.length ? [`DNS = ${t.dns.join(', ')}`] : []),
        '',
        '[Peer]',
        `PublicKey = ${p.publicKey}`,
        ...(p.hasPresharedKey ? ['PresharedKey = <vault:0>'] : []),
        `AllowedIPs = ${p.allowedIPs.join(', ')}`,
        `Endpoint = ${p.endpoint}`,
        'PersistentKeepalive = 25',
        ''
      ].join('\n')
    },
    tunnelImport: async () => 0,
    tunnelExport: async () => true,

    async tunnelConnect(id) {
      for (const other of state.tunnels) if (other.state === 'up') Object.assign(other, { state: 'down', stats: undefined })
      const t = find(id)
      t.state = 'connecting'
      push()
      await wait(1600)
      t.state = 'up'
      t.stats = { rx: 0, tx: 0, latestHandshake: Math.floor(Date.now() / 1000), endpoint: t.peers[0].endpoint }
      state.killSwitch.active = state.settings.killSwitch
      push()
    },
    async tunnelDisconnect(name) {
      const t = find(name)
      t.state = 'disconnecting'
      push()
      await wait(700)
      Object.assign(t, { state: 'down', stats: undefined })
      state.killSwitch.active = false
      push()
    },

    async tunnelSetAutostart(id, on) {
      find(id).autostart = on
      push()
    },

    generateKeypair: async () => ({ privateKey: key('demo-private'), publicKey: key('demo-public') }),
    async settingsSet(patch) {
      Object.assign(state.settings, patch)
      state.killSwitch.active = state.settings.killSwitch && state.tunnels.some((t) => t.state === 'up')
      push()
    },
    async killSwitchRelease() {
      state.killSwitch.active = false
      push()
    },
    async takeoverSet(on) {
      await wait(900)
      state.settings.takeover = on
      state.env.takeover = on ? 'active' : 'off'
      push()
    },
    relaunchElevated: async () => {},

    windowMinimize() {},
    windowMaximize() {},
    windowClose() {}
  }
}
