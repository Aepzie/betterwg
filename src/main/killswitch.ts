import { powershell } from './exec'
import { cidr, complement, formatRange, type Range } from './ipranges'

/**
 * Kill switch built on Windows Firewall block rules.
 *
 * A packet is dropped when its local address is NOT one of the tunnel's own
 * addresses AND its remote address is NOT the WireGuard endpoint (or, if
 * allowed, the local network). Traffic inside the tunnel always carries the
 * tunnel address as its source, so it passes; everything that would leave
 * through a physical adapter is blocked.
 *
 * The rules do not reference adapters, so they hold when the tunnel adapter
 * disappears, when a new network is plugged in, and when betterwg is closed.
 */

const GROUP = 'betterwg'

const need = (s: string): Range => {
  const r = cidr(s)
  if (!r) throw new Error(`Bad address: ${s}`)
  return r
}

const ALWAYS_REMOTE = ['0.0.0.0/8', '127.0.0.0/8', '255.255.255.255', '::/127', 'fe80::/10', 'ff00::/8'].map(need)
const LAN_REMOTE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '224.0.0.0/4', 'fc00::/7'].map(
  need
)
const ALWAYS_LOCAL = ['0.0.0.0/8', '::'].map(need)

export interface KillSwitchInput {
  /** Resolved endpoint addresses of every peer. */
  endpointIps: string[]
  /** The tunnel's own interface addresses, with or without prefix length. */
  tunnelAddresses: string[]
  allowLan: boolean
}

export function addressSets(input: KillSwitchInput): { local: string[]; remote: string[] } {
  const host = (a: string): Range => need(a.split('/')[0])
  const tunnel = [...ALWAYS_LOCAL, ...input.tunnelAddresses.map(host)]
  const reachable = [...ALWAYS_REMOTE, ...(input.allowLan ? LAN_REMOTE : []), ...input.endpointIps.map(host)]
  const both = (holes: Range[]): string[] => [...complement(4, holes), ...complement(6, holes)].map(formatRange)
  return { local: both(tunnel), remote: both(reachable) }
}

const psList = (items: string[]): string => `@(${items.map((i) => `'${i}'`).join(',')})`

export async function arm(input: KillSwitchInput): Promise<void> {
  const { local, remote } = addressSets(input)
  // Addresses come from our own formatter, so they are safe to embed.
  const script = `
$ErrorActionPreference = 'Stop'
Remove-NetFirewallRule -Group '${GROUP}' -ErrorAction SilentlyContinue
$common = @{ Group = '${GROUP}'; Direction = 'Outbound'; Action = 'Block'; Profile = 'Any'; LocalAddress = ${psList(local)} }
New-NetFirewallRule @common -DisplayName 'betterwg kill switch' -RemoteAddress ${psList(remote)} | Out-Null
New-NetFirewallRule @common -DisplayName 'betterwg kill switch (DNS, UDP)' -Protocol UDP -RemotePort 53 | Out-Null
New-NetFirewallRule @common -DisplayName 'betterwg kill switch (DNS, TCP)' -Protocol TCP -RemotePort 53 | Out-Null
`
  const r = await powershell(script)
  if (r.code !== 0) {
    await disarm()
    throw new Error(`Could not arm the kill switch: ${r.stderr.trim().split('\n')[0]}`)
  }
}

export async function disarm(): Promise<void> {
  const r = await powershell(
    `Remove-NetFirewallRule -Group '${GROUP}' -ErrorAction SilentlyContinue; ` +
      `if (Get-NetFirewallRule -Group '${GROUP}' -ErrorAction SilentlyContinue) { exit 1 }`
  )
  if (r.code !== 0) throw new Error('Could not remove the kill switch rules')
}

export async function active(): Promise<boolean> {
  const r = await powershell(
    `if (Get-NetFirewallRule -Group '${GROUP}' -ErrorAction SilentlyContinue) { 'yes' } else { 'no' }`
  )
  return r.stdout.includes('yes')
}

/** Block rules do nothing on a profile whose firewall is switched off. */
export async function firewallEnabled(): Promise<boolean> {
  const r = await powershell(`(Get-NetFirewallProfile | Where-Object { -not $_.Enabled } | Measure-Object).Count`)
  return r.code === 0 && r.stdout.trim() === '0'
}
