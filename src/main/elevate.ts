import { powershell, run } from './exec'

/**
 * Starting elevated without a UAC prompt every time.
 *
 * betterwg needs administrator rights for everything it does. Instead of
 * asking on each start, the first elevated run registers a scheduled task
 * that runs betterwg with the highest privileges of the same user. Later
 * starts are unelevated, trigger that task and step aside.
 *
 * This is only safe when ordinary programs cannot replace what the task
 * runs, so it is limited to installs under Program Files. The task has a
 * fixed command line and gets a clean environment from the scheduler.
 */

const TASK = 'betterwg'
/** Marks a start that came from the task, so it can never trigger it again. */
export const FROM_TASK = '--from-task'

export function installedForAllUsers(exe: string): boolean {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean) as string[]
  return roots.some((root) => exe.toLowerCase().startsWith(root.toLowerCase() + '\\'))
}

/** Asks the scheduler to start the elevated instance. False if there is no usable task. */
export async function startViaTask(): Promise<boolean> {
  return (await run('schtasks.exe', ['/run', '/tn', TASK])).code === 0
}

export async function registerTask(exe: string): Promise<void> {
  const quoted = `'${exe.replace(/'/g, "''")}'`
  const r = await powershell(`
$ErrorActionPreference = 'Stop'
$action = New-ScheduledTaskAction -Execute ${quoted} -Argument '${FROM_TASK}'
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances Parallel
Register-ScheduledTask -TaskName '${TASK}' -Action $action -Principal $principal -Settings $settings -Force | Out-Null
`)
  if (r.code !== 0) throw new Error(`Could not register the start task: ${r.stderr.trim().split('\n')[0]}`)
}

export async function removeTask(): Promise<void> {
  await run('schtasks.exe', ['/delete', '/tn', TASK, '/f'])
}
