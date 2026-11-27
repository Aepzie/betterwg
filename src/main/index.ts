import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import type { SaveTunnelInput, Settings } from '../shared/types'
import { Core } from './core'
import { FROM_TASK, installedForAllUsers, registerTask, removeTask, startViaTask } from './elevate'
import { powershell } from './exec'
import * as killSwitch from './killswitch'
import * as takeover from './takeover'
import { elevated as isElevated } from './wireguard'

// An elevated relaunch does not inherit the dev server address through the
// environment, so it is also accepted as an argument.
const RENDERER_URL_ARG = '--renderer-url='
const rendererUrl =
  process.env.ELECTRON_RENDERER_URL ??
  process.argv.find((a) => a.startsWith(RENDERER_URL_ARG))?.slice(RENDERER_URL_ARG.length)

// The icon and the WireGuard launcher: built by scripts/build-assets.ps1.
const resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')

let win: BrowserWindow | null = null
let core: Core

function createWindow(): void {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 940,
    minHeight: 620,
    frame: false,
    backgroundColor: '#0a0a0b',
    icon: join(resources, 'icon.ico'),
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => {
    // A window opened by the task scheduler would otherwise start in the background.
    win?.show()
    win?.moveTop()
    win?.focus()
  })
  win.on('closed', () => (win = null))

  // The UI is a single local page; anything else opens in the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(rendererUrl ?? 'file://')) e.preventDefault()
  })

  if (rendererUrl) void win.loadURL(rendererUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

/** IPC errors reach the renderer as plain messages, without Electron's prefix. */
function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>): void {
  ipcMain.handle(channel, async (_event, ...args) => {
    core.activity()
    try {
      return { ok: true, value: await fn(...(args as A)) }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
}

/** Starts a second, elevated copy through a UAC prompt. False if the prompt was declined. */
async function startElevatedCopy(): Promise<boolean> {
  const quote = (s: string): string => `'${s.replace(/'/g, "''")}'`
  const args = process.argv.slice(1).filter((a) => !a.startsWith(RENDERER_URL_ARG))
  if (rendererUrl) args.push(RENDERER_URL_ARG + rendererUrl)
  const argList = args.length ? `-ArgumentList ${args.map((a) => quote(`"${a}"`)).join(',')}` : ''
  const r = await powershell(
    `Start-Process -FilePath ${quote(process.execPath)} ${argList} -WorkingDirectory ${quote(process.cwd())} -Verb RunAs`
  )
  return r.code === 0
}

async function relaunchElevated(): Promise<void> {
  app.releaseSingleInstanceLock()
  if (!(await startElevatedCopy())) {
    app.requestSingleInstanceLock()
    throw new Error('Elevation was cancelled')
  }
  app.quit()
}

/** Run by the uninstaller: puts WireGuard and the firewall back as they were. */
async function cleanUpForUninstall(): Promise<void> {
  await takeover.release().catch(() => undefined)
  await killSwitch.disarm().catch(() => undefined)
  await removeTask()
}

function registerIpc(): void {
  handle('state', () => core.state())
  ipcMain.on('activity', () => core.activity())

  handle('vault:create', (password: string) => core.vaultCreate(password))
  handle('vault:unlock', (password: string) => core.vaultUnlock(password))
  handle('vault:lock', () => core.vaultLock())
  handle('vault:changePassword', (current: string, next: string) => core.vaultChangePassword(current, next))

  handle('tunnel:save', (input: SaveTunnelInput) => core.tunnelSave(input))
  handle('tunnel:remove', (id: string) => core.tunnelRemove(id))
  handle('tunnel:conf', (id: string) => core.tunnelConf(id))
  handle('tunnel:connect', (id: string) => core.tunnelConnect(id))
  handle('tunnel:disconnect', (name: string) => core.tunnelDisconnect(name))
  handle('tunnel:autostart', (id: string, on: boolean) => core.tunnelSetAutostart(id, on))
  handle('tunnel:import', async () => {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Import WireGuard configs',
      filters: [{ name: 'WireGuard config', extensions: ['conf'] }],
      properties: ['openFile', 'multiSelections']
    })
    return r.canceled ? 0 : core.tunnelImport(r.filePaths)
  })
  handle('tunnel:export', async (id: string) => {
    const name = core.state().tunnels.find((t) => t.id === id)?.name ?? 'tunnel'
    const r = await dialog.showSaveDialog(win!, {
      title: 'Export config with keys',
      defaultPath: `${name}.conf`,
      filters: [{ name: 'WireGuard config', extensions: ['conf'] }]
    })
    if (r.canceled || !r.filePath) return false
    await core.tunnelExport(id, r.filePath)
    return true
  })

  handle('keys:generate', () => core.generateKeypair())
  handle('settings:set', (patch: Partial<Settings>) => core.settingsSet(patch))
  handle('killswitch:release', () => core.killSwitchRelease())
  handle('takeover:set', (on: boolean) => core.takeoverSet(on))
  handle('app:relaunchElevated', relaunchElevated)

  ipcMain.on('window:minimize', () => win?.minimize())
  ipcMain.on('window:maximize', () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()))
  ipcMain.on('window:close', () => win?.close())
}

async function boot(): Promise<void> {
  const elevated = await isElevated()

  if (process.argv.includes('--uninstall')) {
    if (elevated) await cleanUpForUninstall()
    return app.quit()
  }

  // The installed app is started unelevated (shortcut, WireGuard launcher) and
  // hands over to an elevated copy: silently through the scheduled task once
  // that exists, through a single UAC prompt before that.
  if (!elevated && app.isPackaged && !process.argv.includes(FROM_TASK)) {
    if ((await startViaTask()) || (await startElevatedCopy())) return app.quit()
    // Prompt declined: carry on without rights, the UI explains what is missing.
  }

  if (!app.requestSingleInstanceLock()) return app.quit()
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.show()
    win?.focus()
  })

  if (elevated && app.isPackaged && installedForAllUsers(process.execPath)) {
    void registerTask(process.execPath).catch((e: Error) => console.error(e.message))
  }

  {
    core = new Core(app.getPath('userData'), app.getVersion(), (state) => win?.webContents.send('state', state), {
      shim: join(resources, 'wireguard-shim.exe'),
      // program, arguments, working directory: what the launcher runs to open this app
      launch: app.isPackaged ? [process.execPath] : [process.execPath, `"${app.getAppPath()}"`, process.cwd()]
    })
    registerIpc()
    await core.init()
    createWindow()
    setInterval(() => void core.tick(), 1000)
  }
}

// Tunnels are Windows services and keep running after the window closes.
app.on('window-all-closed', () => app.quit())
void app.whenReady().then(boot)
