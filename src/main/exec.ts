import { execFile } from 'node:child_process'

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

/** Runs a program without a shell. Never rejects; inspect `code`. */
export function run(file: string, args: string[], timeoutMs = 20_000): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0
      resolve({ code, stdout, stderr: stderr || (err && code === 1 ? err.message : '') })
    })
  })
}

/** Runs a PowerShell script passed out-of-band, so no quoting can break it. */
export function powershell(script: string, timeoutMs = 30_000): Promise<ExecResult> {
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    timeoutMs
  )
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
