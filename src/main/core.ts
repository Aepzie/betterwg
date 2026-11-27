import { randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { basename, join } from 'node:path'
import type { AppState, SaveTunnelInput, Settings, Takeover, TunnelState, TunnelView } from '../shared/types'
import {
  extractSecrets,
  generateKeypair,
  injectSecrets,
  parseEndpoint,
  publicKeyFor,
  summarize,
  validateName
} from './conf'
import * as killSwitch from './killswitch'
import * as takeover from './takeover'
import { Vault } from './vault'
import * as wg from './wireguard'

interface Profile {
  id: string
  name: string
  /** Config text with secrets replaced by vault references. */
  conf: string
  publicKey: string
  /** Last known addresses per endpoint host, for reconnecting without DNS. */
  resolved?: Record<string, string[]>
  /** Keep the runnable config on disk so Windows can start the tunnel at boot. */
  autostart?: boolean
  createdAt: number
  updatedAt: number
}

const DEFAULT_SETTINGS: Settings = { killSwitch: false, allowLan: true, autoLockMinutes: 15, takeover: true }

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

function writeJson(file: string, value: unknown): void {
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2))
  renameSync(`${file}.tmp`, file)
}

export class Core {
  readonly vault: Vault
  private profiles: Profile[]
  private settings: Settings
  private readonly profilesFile: string
  private readonly settingsFile: string

  private wgInstalled = false
  private elevated = false
  private ksActive = false
  private takeover: Takeover = 'off'
  private takeoverError?: string
  private live = new Map<string, wg.LiveInterface>()
  private readonly transitional = new Map<string, TunnelState>()
  private lastActivity = Date.now()
  private ticking = false

  constructor(
    dir: string,
    private readonly version: string,
    private readonly emit: (state: AppState) => void,
    /** The launcher that replaces wireguard.exe, and the command that starts this app. */
    private readonly launcher: { shim: string; launch: string[] }
  ) {
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.profilesFile = join(dir, 'tunnels.json')
    this.settingsFile = join(dir, 'settings.json')
    this.vault = new Vault(join(dir, 'vault.json'))
    this.profiles = readJson<Profile[]>(this.profilesFile, [])
    this.settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(this.settingsFile, {}) }
  }

  async init(): Promise<void> {
    this.wgInstalled = wg.installed()
    this.takeover = takeover.status()
    this.elevated = await wg.elevated()
    if (this.elevated) this.ksActive = await killSwitch.active()
    // Unless the user switched it off, betterwg puts itself in front of
    // WireGuard on its own. Repeating this on every start also repairs the
    // launcher after a WireGuard update and keeps its path to this app current.
    if (this.settings.takeover && this.wgInstalled && this.elevated) await this.applyTakeover(true)
    await this.tick()
  }

  state(): AppState {
    const tunnels: TunnelView[] = this.profiles.map((p) => {
      const live = this.live.get(p.name)
      const state = this.transitional.get(p.name) ?? (live ? 'up' : 'down')
      return {
        id: p.id,
        name: p.name,
        publicKey: p.publicKey,
        ...summarize(p.conf),
        autostart: !!p.autostart,
        state,
        stats: live?.stats,
        updatedAt: p.updatedAt
      }
    })
    const managed = new Set(this.profiles.map((p) => p.name))
    return {
      env: {
        wireguardInstalled: this.wgInstalled,
        elevated: this.elevated,
        version: this.version,
        takeover: this.takeover,
        takeoverError: this.takeoverError
      },
      vault: { exists: this.vault.exists, unlocked: this.vault.unlocked },
      settings: this.settings,
      killSwitch: { active: this.ksActive },
      tunnels,
      external: [...this.live]
        .filter(([name]) => !managed.has(name))
        .map(([name, l]) => ({ name, publicKey: l.publicKey, stats: l.stats }))
    }
  }

  private push(): void {
    this.emit(this.state())
  }

  /** Called once a second: refreshes live tunnel data and enforces auto-lock. */
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      if (this.wgInstalled && this.elevated) this.live = await wg.live()
      const idle = this.settings.autoLockMinutes * 60_000
      if (this.vault.unlocked && idle > 0 && Date.now() - this.lastActivity > idle) this.vault.lock()
      this.push()
    } finally {
      this.ticking = false
    }
  }

  activity(): void {
    this.lastActivity = Date.now()
  }

  // ── vault ────────────────────────────────────────────────────────────────

  async vaultCreate(password: string): Promise<void> {
    await this.vault.create(password)
    this.activity()
    this.push()
  }

  async vaultUnlock(password: string): Promise<boolean> {
    const ok = await this.vault.unlock(password)
    this.activity()
    this.push()
    return ok
  }

  vaultLock(): void {
    this.vault.lock()
    this.push()
  }

  vaultChangePassword(current: string, next: string): Promise<boolean> {
    return this.vault.changePassword(current, next)
  }

  // ── tunnels ──────────────────────────────────────────────────────────────

  private profile(id: string): Profile {
    const p = this.profiles.find((x) => x.id === id)
    if (!p) throw new Error('Tunnel not found')
    return p
  }

  private saveProfiles(): void {
    writeJson(this.profilesFile, this.profiles)
  }

  tunnelSave(input: SaveTunnelInput): string {
    if (!this.vault.unlocked) throw new Error('Vault is locked')
    const name = input.name.trim()
    validateName(name)
    const existing = input.id ? this.profile(input.id) : undefined
    if (this.profiles.some((p) => p.id !== existing?.id && p.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`A tunnel named "${name}" already exists`)
    }
    if (existing && this.live.has(existing.name)) throw new Error('Disconnect the tunnel before editing it')

    const previous = existing ? (this.vault.get(existing.id) ?? undefined) : undefined
    const { redacted, secrets } = extractSecrets(input.conf, previous)
    const now = Date.now()
    const profile: Profile = {
      id: existing?.id ?? randomUUID(),
      name,
      conf: redacted,
      publicKey: publicKeyFor(secrets.privateKey),
      autostart: existing?.autostart,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    this.vault.set(profile.id, secrets)
    this.profiles = existing ? this.profiles.map((p) => (p.id === profile.id ? profile : p)) : [...this.profiles, profile]
    this.saveProfiles()
    this.push()
    return profile.id
  }

  tunnelRemove(id: string): void {
    const p = this.profile(id)
    if (this.live.has(p.name)) throw new Error('Disconnect the tunnel before deleting it')
    this.vault.delete(id)
    this.profiles = this.profiles.filter((x) => x.id !== id)
    this.saveProfiles()
    this.push()
  }

  tunnelConf(id: string): string {
    return this.profile(id).conf
  }

  /** Imports .conf files, returns how many were added. Throws on the first bad file. */
  async tunnelImport(paths: string[]): Promise<number> {
    let added = 0
    for (const path of paths) {
      const base = basename(path).replace(/\.conf$/i, '').replace(/[^a-zA-Z0-9_=+.-]/g, '-').slice(0, 28) || 'tunnel'
      let name = base
      for (let i = 2; this.profiles.some((p) => p.name.toLowerCase() === name.toLowerCase()); i++) name = `${base}-${i}`
      try {
        this.tunnelSave({ name, conf: await readFile(path, 'utf8') })
      } catch (e) {
        throw new Error(`${basename(path)}: ${(e as Error).message}`)
      }
      added++
    }
    return added
  }

  async tunnelExport(id: string, path: string): Promise<void> {
    const p = this.profile(id)
    const secrets = this.vault.get(id)
    if (!secrets) throw new Error('Vault has no keys for this tunnel')
    await writeFile(path, injectSecrets(p.conf, secrets))
  }

  private requireReady(): void {
    if (!this.wgInstalled) throw new Error('WireGuard is not installed')
    if (!this.elevated) throw new Error('Administrator rights are required to control tunnels')
  }

  private managedUp(): Profile[] {
    return this.profiles.filter((p) => this.live.has(p.name))
  }

  /**
   * Installs the firewall rules for a profile. Returns the endpoint each peer
   * was pinned to, so WireGuard never has to resolve a name through the block.
   */
  private async arm(p: Profile): Promise<Map<number, string>> {
    const summary = summarize(p.conf)
    const pins = new Map<number, string>()
    const endpointIps: string[] = []
    const resolved: Record<string, string[]> = {}

    for (const [index, peer] of summary.peers.entries()) {
      const ep = peer.endpoint && parseEndpoint(peer.endpoint)
      if (!ep) continue
      let ips: string[]
      if (isIP(ep.host)) ips = [ep.host]
      else {
        try {
          ips = (await lookup(ep.host, { all: true })).map((a) => a.address)
        } catch {
          ips = p.resolved?.[ep.host] ?? []
        }
        if (!ips.length) throw new Error(`Cannot resolve ${ep.host}`)
        resolved[ep.host] = ips
      }
      endpointIps.push(...ips)
      const pin = ips.find((ip) => isIP(ip) === 4) ?? ips[0]
      pins.set(index, isIP(pin) === 6 ? `[${pin}]:${ep.port}` : `${pin}:${ep.port}`)
    }

    if (Object.keys(resolved).length) {
      p.resolved = { ...p.resolved, ...resolved }
      this.saveProfiles()
    }
    if (!(await killSwitch.firewallEnabled())) {
      throw new Error('Windows Firewall is turned off, so the kill switch cannot block anything')
    }
    await killSwitch.arm({ endpointIps, tunnelAddresses: summary.addresses, allowLan: this.settings.allowLan })
    this.ksActive = true
    return pins
  }

  private async disarm(): Promise<void> {
    await killSwitch.disarm()
    this.ksActive = false
  }

  async tunnelConnect(id: string): Promise<void> {
    const p = this.profile(id)
    this.requireReady()
    const secrets = this.vault.get(id)
    if (!secrets) throw new Error('Vault has no keys for this tunnel')

    this.transitional.set(p.name, 'connecting')
    this.push()
    const wasArmed = this.ksActive
    try {
      for (const other of this.managedUp()) if (other.id !== id) await wg.down(other.name)
      const pins = this.settings.killSwitch ? await this.arm(p) : undefined
      await wg.up(p.name, injectSecrets(p.conf, secrets, pins), !!p.autostart)
    } catch (e) {
      // A failed first connect must not leave the machine cut off. If the kill
      // switch was already holding, it keeps holding.
      if (this.ksActive && !wasArmed) await this.disarm().catch(() => undefined)
      throw e
    } finally {
      this.transitional.delete(p.name)
      await this.tick()
    }
  }

  /**
   * Rewrites the on-disk config of a running autostart tunnel. With the kill
   * switch armed the endpoint has to be pinned, because DNS is blocked at boot.
   */
  private async refreshKeptConf(p: Profile, pins?: Map<number, string>): Promise<void> {
    const secrets = this.vault.get(p.id)
    if (!secrets) throw new Error('Vault has no keys for this tunnel')
    await wg.keepConf(p.name, injectSecrets(p.conf, secrets, pins))
  }

  /**
   * Autostart means: a tunnel that was connected when Windows shut down comes
   * back at boot. The price is that its key stays on disk, outside the vault,
   * for as long as it is connected.
   */
  async tunnelSetAutostart(id: string, on: boolean): Promise<void> {
    const p = this.profile(id)
    if (this.live.has(p.name)) {
      this.requireReady()
      if (on) await this.refreshKeptConf(p, this.ksActive ? await this.arm(p) : undefined)
      else await wg.dropConf(p.name)
    }
    p.autostart = on
    this.saveProfiles()
    this.push()
  }

  /** A deliberate disconnect also lifts the kill switch. */
  async tunnelDisconnect(name: string): Promise<void> {
    this.requireReady()
    this.transitional.set(name, 'disconnecting')
    this.push()
    try {
      await wg.down(name)
      if (this.ksActive) await this.disarm()
    } finally {
      this.transitional.delete(name)
      await this.tick()
    }
  }

  // ── settings ─────────────────────────────────────────────────────────────

  async settingsSet(patch: Partial<Settings>): Promise<void> {
    const before = this.settings
    const next = { ...before, ...patch }
    if (next.killSwitch !== before.killSwitch || next.allowLan !== before.allowLan) {
      this.requireReady()
      this.settings = next
      const [up] = this.managedUp()
      try {
        if (next.killSwitch && up) {
          const pins = await this.arm(up)
          if (up.autostart && this.vault.unlocked) await this.refreshKeptConf(up, pins)
        } else if (!next.killSwitch && this.ksActive) await this.disarm()
      } catch (e) {
        this.settings = before
        throw e
      }
    }
    this.settings = next
    writeJson(this.settingsFile, this.settings)
    this.push()
  }

  async killSwitchRelease(): Promise<void> {
    this.requireReady()
    await this.disarm()
    this.push()
  }

  /** Makes starting WireGuard open betterwg, or puts WireGuard back as it was. */
  async takeoverSet(on: boolean): Promise<void> {
    this.requireReady()
    this.settings = { ...this.settings, takeover: on }
    writeJson(this.settingsFile, this.settings)
    await this.applyTakeover(on)
    this.push()
    if (this.takeoverError) throw new Error(this.takeoverError)
  }

  /** Never throws: a failed swap must not keep the app from starting. */
  private async applyTakeover(on: boolean): Promise<void> {
    try {
      if (on) await takeover.take(this.launcher.shim, this.launcher.launch)
      else await takeover.release()
      this.takeoverError = undefined
    } catch (e) {
      this.takeoverError = (e as Error).message
    }
    this.takeover = takeover.status()
    this.wgInstalled = wg.installed()
  }

  generateKeypair = generateKeypair
}
