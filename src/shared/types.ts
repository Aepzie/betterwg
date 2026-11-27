export type TunnelState = 'down' | 'connecting' | 'up' | 'disconnecting'

export interface PeerView {
  publicKey: string
  endpoint?: string
  allowedIPs: string[]
  persistentKeepalive?: number
  hasPresharedKey: boolean
}

export interface LiveStats {
  /** Bytes received / sent since the tunnel came up. */
  rx: number
  tx: number
  /** Unix seconds of the most recent handshake, 0 if none yet. */
  latestHandshake: number
  endpoint?: string
}

export interface TunnelView {
  id: string
  name: string
  publicKey: string
  addresses: string[]
  dns: string[]
  mtu?: number
  peers: PeerView[]
  /** True when a peer routes 0.0.0.0/0 or ::/0. */
  fullTunnel: boolean
  /** Comes back at boot if it was connected at shutdown. */
  autostart: boolean
  state: TunnelState
  stats?: LiveStats
  updatedAt: number
}

/** A tunnel that is running in WireGuard but was not started by betterwg. */
export interface ExternalTunnel {
  name: string
  publicKey: string
  stats: LiveStats
}

export interface Settings {
  killSwitch: boolean
  /** Keep the local network reachable while the kill switch is armed. */
  allowLan: boolean
  /** Lock the vault after this many idle minutes. 0 disables. */
  autoLockMinutes: number
  /** Put betterwg in front of WireGuard, so starting WireGuard opens this app. */
  takeover: boolean
}

/**
 * Whether starting WireGuard opens betterwg. `overwritten` means a WireGuard
 * update or repair has put its own program back in front.
 */
export type Takeover = 'off' | 'active' | 'overwritten'

export interface AppState {
  env: {
    wireguardInstalled: boolean
    elevated: boolean
    version: string
    takeover: Takeover
    /** Why the last attempt to take over failed, if it did. */
    takeoverError?: string
    demo?: boolean
  }
  vault: { exists: boolean; unlocked: boolean }
  settings: Settings
  /** `active` means the firewall rules are currently installed. */
  killSwitch: { active: boolean }
  tunnels: TunnelView[]
  external: ExternalTunnel[]
}

export interface SaveTunnelInput {
  id?: string
  name: string
  conf: string
}

export interface Keypair {
  privateKey: string
  publicKey: string
}

export interface Bridge {
  getState(): Promise<AppState>
  onState(cb: (s: AppState) => void): () => void
  activity(): void

  vaultCreate(password: string): Promise<void>
  vaultUnlock(password: string): Promise<boolean>
  vaultLock(): Promise<void>
  vaultChangePassword(current: string, next: string): Promise<boolean>

  tunnelSave(input: SaveTunnelInput): Promise<string>
  tunnelRemove(id: string): Promise<void>
  /** Config text with secrets replaced by vault references. */
  tunnelConf(id: string): Promise<string>
  tunnelImport(): Promise<number>
  tunnelExport(id: string): Promise<boolean>
  tunnelConnect(id: string): Promise<void>
  tunnelDisconnect(name: string): Promise<void>
  tunnelSetAutostart(id: string, on: boolean): Promise<void>

  generateKeypair(): Promise<Keypair>
  settingsSet(patch: Partial<Settings>): Promise<void>
  killSwitchRelease(): Promise<void>
  takeoverSet(on: boolean): Promise<void>
  relaunchElevated(): Promise<void>

  windowMinimize(): void
  windowMaximize(): void
  windowClose(): void
}
