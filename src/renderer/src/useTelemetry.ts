import { useRef } from 'react'
import type { AppState } from '../../shared/types'

export interface Sample {
  rx: number
  tx: number
}

export const HISTORY = 90

interface Track {
  rx: number
  tx: number
  at: number
  samples: Sample[]
}

/**
 * Turns the byte counters WireGuard reports into per-second rates and keeps a
 * short history per tunnel. Updated in place on every state push.
 */
export function useTelemetry(state: AppState | null): (name: string) => Sample[] {
  const tracks = useRef(new Map<string, Track>())
  const seen = useRef<AppState | null>(null)

  if (state && seen.current !== state) {
    seen.current = state
    const now = performance.now()
    const live = new Set<string>()
    for (const t of [...state.tunnels, ...state.external]) {
      if (!t.stats) continue
      live.add(t.name)
      const prev = tracks.current.get(t.name)
      // Counters going backwards means the tunnel restarted.
      if (!prev || t.stats.rx < prev.rx || t.stats.tx < prev.tx) {
        tracks.current.set(t.name, { rx: t.stats.rx, tx: t.stats.tx, at: now, samples: [] })
        continue
      }
      const dt = (now - prev.at) / 1000
      if (dt < 0.5) continue
      const sample = { rx: (t.stats.rx - prev.rx) / dt, tx: (t.stats.tx - prev.tx) / dt }
      tracks.current.set(t.name, {
        rx: t.stats.rx,
        tx: t.stats.tx,
        at: now,
        samples: [...prev.samples, sample].slice(-HISTORY)
      })
    }
    for (const name of tracks.current.keys()) if (!live.has(name)) tracks.current.delete(name)
  }

  return (name) => tracks.current.get(name)?.samples ?? []
}
