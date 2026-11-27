const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB']

/** Splits a byte count into a number and unit so they can be styled apart. */
export function bytes(n: number): [string, string] {
  let i = 0
  let v = n
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024
    i++
  }
  return [i === 0 ? String(Math.round(v)) : v.toFixed(v < 10 ? 2 : v < 100 ? 1 : 0), UNITS[i]]
}

export function ago(unixSeconds: number, now = Date.now()): string {
  if (!unixSeconds) return 'never'
  const s = Math.max(0, Math.floor(now / 1000 - unixSeconds))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s ago`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m ago`
}

export const shortKey = (key: string): string => (key.length > 16 ? `${key.slice(0, 8)}…${key.slice(-5)}` : key)

export const host = (endpoint?: string): string => endpoint?.replace(/:\d+$/, '') ?? 'no endpoint'
