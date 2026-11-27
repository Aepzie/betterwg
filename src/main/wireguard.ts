import { existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LiveStats } from '../shared/types'
import { run, sleep } from './exec'

/**
 * betterwg does not ship its own tunnel driver. It drives the official
 * WireGuard for Windows install: `wireguard.exe` to run tunnels as services
 * and `wg.exe` to read live state.
 */

export const WG_DIR = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'WireGuard')
/** Where Windows and every shortcut expect WireGuard. May be betterwg's launcher. */
export const FRONT_EXE = join(WG_DIR, 'wireguard.exe')
/** The real WireGuard after betterwg has taken over the front door. */
export const ORIG_EXE = join(WG_DIR, 'wireguard.orig.exe')
const WG_EXE = join(WG_DIR, 'wg.exe')

const SHIM_MARKER = 'betterwg-shim'

export function isShim(file: string): boolean {
  try {
    // The launcher is a few kilobytes, WireGuard several megabytes.
    return statSync(file).size < 1 << 20 && readFileSync(file).includes(SHIM_MARKER)
  } catch {
    return false
  }
}

/**
 * The executable that really is WireGuard. Tunnel services are registered
 * with whichever path installs them, so this must never be the launcher.
 */
let realExe: string | undefined
function exe(): string {
  return (realExe ??= isShim(FRONT_EXE) && existsSync(ORIG_EXE) ? ORIG_EXE : FRONT_EXE)
}

/** Call after wireguard.exe has been swapped. */
export function refreshExe(): void {
  realExe = undefined
}
const RUN_DIR = join(process.env.ProgramData ?? 'C:\\ProgramData', 'betterwg', 'run')

export interface LiveInterface {
  publicKey: string
  stats: LiveStats
}

export function installed(): boolean {
  return existsSync(exe()) && existsSync(WG_EXE)
}

/** High or System integrity level, checked by SID so it works in any locale. */
export async function elevated(): Promise<boolean> {
  const r = await run('whoami.exe', ['/groups', '/fo', 'csv', '/nh'])
  return /S-1-16-(12288|16384)/.test(r.stdout)
}

/** Parses `wg show all dump`. The private key column is dropped unread. */
export function parseDump(dump: string): Map<string, LiveInterface> {
  const out = new Map<string, LiveInterface>()
  for (const row of dump.split(/\r?\n/)) {
    const f = row.split('\t')
    if (f.length === 5) {
      out.set(f[0], { publicKey: f[2], stats: { rx: 0, tx: 0, latestHandshake: 0 } })
    } else if (f.length === 9) {
      const s = out.get(f[0])?.stats
      if (!s) continue
      s.rx += Number(f[6])
      s.tx += Number(f[7])
      const handshake = Number(f[5])
      if (handshake >= s.latestHandshake) {
        s.latestHandshake = handshake
        if (f[3] !== '(none)') s.endpoint = f[3]
      }
    }
  }
  return out
}

export async function live(): Promise<Map<string, LiveInterface>> {
  const r = await run(WG_EXE, ['show', 'all', 'dump'], 5_000)
  return r.code === 0 ? parseDump(r.stdout) : new Map()
}

export async function serviceExists(service: string): Promise<boolean> {
  // 1060 = ERROR_SERVICE_DOES_NOT_EXIST
  return (await run('sc.exe', ['query', service])).code !== 1060
}

const tunnelService = (name: string): string => `WireGuardTunnel$${name}`

export async function waitFor(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await sleep(250)
  }
  return false
}

async function shred(file: string): Promise<void> {
  try {
    const { size } = await stat(file)
    await writeFile(file, Buffer.alloc(size))
  } catch {
    // already gone
  }
  await rm(file, { force: true })
}

const confPath = (name: string): string => join(RUN_DIR, `${name}.conf`)

/** Creates the runtime directory, readable by SYSTEM and Administrators only. */
async function prepareRunDir(): Promise<void> {
  await mkdir(RUN_DIR, { recursive: true })
  const acl = await run('icacls.exe', [
    RUN_DIR,
    '/inheritance:r',
    '/grant:r',
    '*S-1-5-18:(OI)(CI)F',
    '*S-1-5-32-544:(OI)(CI)F'
  ])
  if (acl.code !== 0) throw new Error('Could not lock down the runtime directory')
}

/**
 * Leaves a running tunnel's config where its service expects it, so Windows
 * can start the tunnel at boot without the vault.
 */
export async function keepConf(name: string, conf: string): Promise<void> {
  await prepareRunDir()
  await writeFile(confPath(name), conf)
}

export function dropConf(name: string): Promise<void> {
  return shred(confPath(name))
}

/**
 * Brings a tunnel up. Unless `keep` is set, the config with the real keys
 * exists on disk only for the moment WireGuard needs to read it, in a
 * directory that only SYSTEM and Administrators can open, and is wiped as
 * soon as the tunnel is running.
 */
export async function up(name: string, conf: string, keep = false): Promise<void> {
  await prepareRunDir()

  if (await serviceExists(tunnelService(name))) {
    await run(exe(), ['/uninstalltunnelservice', name])
    await waitFor(async () => !(await serviceExists(tunnelService(name))), 8_000)
  }

  const file = confPath(name)
  await writeFile(file, conf)
  let running = false
  try {
    const r = await run(exe(), ['/installtunnelservice', file])
    if (r.code !== 0) {
      throw new Error(`WireGuard rejected the tunnel${r.stderr ? `: ${r.stderr.trim()}` : ` (exit ${r.code})`}`)
    }
    const ok = await waitFor(async () => (await live()).has(name), 12_000)
    if (!ok) {
      await run(exe(), ['/uninstalltunnelservice', name])
      throw new Error('Tunnel did not come up. Check the WireGuard log for details.')
    }
    running = true
  } finally {
    if (!running || !keep) await shred(file)
  }
}

export async function down(name: string): Promise<void> {
  const r = await run(exe(), ['/uninstalltunnelservice', name])
  if (r.code !== 0 && (await serviceExists(tunnelService(name)))) {
    throw new Error(`WireGuard could not stop the tunnel (exit ${r.code})`)
  }
  await dropConf(name)
  await waitFor(async () => !(await live()).has(name), 8_000)
}
