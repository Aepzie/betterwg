import { isIP } from 'node:net'

/** Inclusive address range within one IP family. */
export interface Range {
  v: 4 | 6
  lo: bigint
  hi: bigint
}

const MAX = { 4: (1n << 32n) - 1n, 6: (1n << 128n) - 1n }
const BITS = { 4: 32, 6: 128 }

export function parseIp(input: string): { v: 4 | 6; n: bigint } | null {
  const ip = input.split('%')[0]
  const v = isIP(ip)
  if (v === 4) {
    return { v: 4, n: ip.split('.').reduce((acc, part) => (acc << 8n) | BigInt(part), 0n) }
  }
  if (v === 6) {
    const [head, tail] = ip.split('::')
    const groups = (s: string | undefined): string[] => (s ? s.split(':') : [])
    const h = groups(head)
    const t = groups(tail)
    const fill = tail === undefined ? 0 : 8 - h.length - t.length
    const all = [...h, ...Array<string>(fill).fill('0'), ...t]
    if (all.length !== 8) return null // embedded IPv4 notation is not needed here
    return { v: 6, n: all.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n) }
  }
  return null
}

export function formatIp(v: 4 | 6, n: bigint): string {
  if (v === 4) {
    return [24n, 16n, 8n, 0n].map((s) => ((n >> s) & 0xffn).toString()).join('.')
  }
  const groups: string[] = []
  for (let i = 7n; i >= 0n; i--) groups.push(((n >> (i * 16n)) & 0xffffn).toString(16))
  return groups.join(':')
}

/** Accepts `1.2.3.4`, `1.2.3.0/24` and the IPv6 equivalents. */
export function cidr(input: string): Range | null {
  const [addr, prefix] = input.split('/')
  const ip = parseIp(addr)
  if (!ip) return null
  const bits = BITS[ip.v]
  const len = prefix === undefined ? bits : Number(prefix)
  if (!Number.isInteger(len) || len < 0 || len > bits) return null
  const host = (1n << BigInt(bits - len)) - 1n
  const lo = ip.n & ~host & MAX[ip.v]
  return { v: ip.v, lo, hi: lo | host }
}

/** Everything in the family that is not covered by `holes`. */
export function complement(v: 4 | 6, holes: Range[]): Range[] {
  const sorted = holes.filter((r) => r.v === v).sort((a, b) => (a.lo < b.lo ? -1 : a.lo > b.lo ? 1 : 0))
  const out: Range[] = []
  let cursor = 0n
  for (const hole of sorted) {
    if (hole.lo > cursor) out.push({ v, lo: cursor, hi: hole.lo - 1n })
    if (hole.hi + 1n > cursor) cursor = hole.hi + 1n
  }
  if (cursor <= MAX[v]) out.push({ v, lo: cursor, hi: MAX[v] })
  return out
}

export function formatRange(r: Range): string {
  return r.lo === r.hi ? formatIp(r.v, r.lo) : `${formatIp(r.v, r.lo)}-${formatIp(r.v, r.hi)}`
}
