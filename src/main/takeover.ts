import { existsSync } from 'node:fs'
import { copyFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Takeover } from '../shared/types'
import { powershell, run } from './exec'
import { FRONT_EXE, isShim, ORIG_EXE, refreshExe, serviceExists, waitFor, WG_DIR } from './wireguard'

/**
 * Makes "open WireGuard" open betterwg.
 *
 * WireGuard is a native program, so there is no script to patch the way a
 * client mod patches an Electron app. Instead the front door is swapped:
 *
 *   wireguard.exe       becomes a small launcher that opens betterwg
 *   wireguard.orig.exe  is the untouched original, which keeps doing the work
 *
 * WireGuard's own manager (its window, tray icon and updater) is switched off,
 * and existing tunnel services are pointed at the original so they still start.
 * Everything is undone by `release`.
 */

const LAUNCH_FILE = join(WG_DIR, 'betterwg.launch')
const MANAGER = 'WireGuardManager'

export function status(): Takeover {
  const shim = isShim(FRONT_EXE)
  if (shim && existsSync(ORIG_EXE)) return 'active'
  // The original was set aside but wireguard.exe is WireGuard again: an
  // update or repair has put its own file back.
  if (!shim && existsSync(ORIG_EXE)) return 'overwritten'
  return 'off'
}

/** Removes a file, or moves it aside if a running tunnel still holds it. */
async function discard(file: string): Promise<void> {
  try {
    await rm(file, { force: true })
  } catch {
    await rename(file, `${file}.${Date.now()}.old`)
  }
}

async function sweep(): Promise<void> {
  for (const name of await readdir(WG_DIR)) {
    if (name.endsWith('.old')) await rm(join(WG_DIR, name), { force: true }).catch(() => undefined)
  }
}

/** Points every installed tunnel service at the given executable name. */
async function repointServices(target: 'wireguard.exe' | 'wireguard.orig.exe'): Promise<void> {
  const r = await powershell(`
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_Service -Filter "Name LIKE 'WireGuardTunnel$%'" | ForEach-Object {
  $path = $_.PathName -replace '\\\\wireguard(\\.orig)?\\.exe', '\\${target}'
  if ($path -ne $_.PathName) {
    $result = Invoke-CimMethod -InputObject $_ -MethodName Change -Arguments @{ PathName = $path }
    if ($result.ReturnValue -ne 0) { throw "Could not update service $($_.Name)" }
  }
}`)
  if (r.code !== 0) throw new Error(`Could not update the tunnel services: ${r.stderr.trim().split('\n')[0]}`)
}

/**
 * @param shim   the launcher to install as wireguard.exe
 * @param launch program, arguments and working directory that start betterwg
 */
export async function take(shim: string, launch: string[]): Promise<void> {
  if (!existsSync(shim)) throw new Error('The betterwg launcher is missing from this build')
  await sweep()

  if (status() !== 'active') {
    // Here wireguard.exe is the real one. Its manager owns the window and tray.
    await run(FRONT_EXE, ['/uninstallmanagerservice'])
    await waitFor(async () => !(await serviceExists(MANAGER)), 10_000)

    if (existsSync(ORIG_EXE)) await discard(ORIG_EXE)
    // Renaming works even while tunnel services are running from this file.
    await rename(FRONT_EXE, ORIG_EXE)
    try {
      await copyFile(shim, FRONT_EXE)
      await repointServices('wireguard.orig.exe')
    } catch (e) {
      await rm(FRONT_EXE, { force: true }).catch(() => undefined)
      await rename(ORIG_EXE, FRONT_EXE)
      refreshExe()
      throw e
    }
  }
  await writeFile(LAUNCH_FILE, launch.join('\r\n'))
  refreshExe()
}

export async function release(): Promise<void> {
  const state = status()
  await rm(LAUNCH_FILE, { force: true })
  if (state === 'active') {
    await rm(FRONT_EXE)
    await rename(ORIG_EXE, FRONT_EXE)
    refreshExe()
    await repointServices('wireguard.exe')
    // Brings back WireGuard's own window, tray icon and updater.
    await run(FRONT_EXE, ['/installmanagerservice'])
  } else if (state === 'overwritten') {
    await repointServices('wireguard.exe')
    await discard(ORIG_EXE)
    refreshExe()
  }
  await sweep()
}
