import { useEffect, useRef } from 'react'
import type { TunnelState } from '../../../shared/types'
import { Icon } from './Icon'

const TICKS = 120
const SIZE = 300

const COLORS = {
  idle: [62, 62, 60],
  live: [198, 255, 58],
  busy: [255, 178, 36],
  blocked: [255, 77, 46]
} as const

/**
 * The ring around the power button. Each tick is a meter: while the tunnel is
 * up, tick length follows the traffic rate, so the ring visibly breathes with
 * what is going through the tunnel.
 */
export function Dial(props: {
  state: TunnelState
  /** Combined bytes per second. */
  rate: number
  blocked: boolean
  disabled?: boolean
  onToggle: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const live = useRef(props)
  live.current = props

  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')!
    const dpr = window.devicePixelRatio || 1
    el.width = SIZE * dpr
    el.height = SIZE * dpr
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let frame = 0
    let level = 0
    let energy = 0 // 0 = off, 1 = fully lit; eases between states
    const start = performance.now()

    const draw = (now: number): void => {
      const { state, rate, blocked } = live.current
      const t = still ? 0 : (now - start) / 1000
      const up = state === 'up'
      const busy = state === 'connecting' || state === 'disconnecting'

      // log scale: 1 KiB/s barely moves the ring, 100 MiB/s fills it
      const target = up ? Math.min(1, Math.log10(1 + rate / 1024) / 5) : 0
      level += (target - level) * 0.06
      energy += ((up || busy ? 1 : 0) - energy) * 0.07

      const [r, g, b] = blocked && !up ? COLORS.blocked : busy ? COLORS.busy : COLORS.live
      const [ir, ig, ib] = blocked && !up ? COLORS.blocked : COLORS.idle

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, SIZE, SIZE)
      ctx.translate(SIZE / 2, SIZE / 2)
      ctx.lineCap = 'round'

      for (let i = 0; i < TICKS; i++) {
        const a = (i / TICKS) * Math.PI * 2 - Math.PI / 2
        const major = i % 10 === 0

        // two travelling waves give an organic, non-repeating surface
        const wave =
          0.5 + 0.5 * Math.sin(i * 0.31 + t * 2.1) * Math.sin(i * 0.083 - t * 1.3) + 0.25 * Math.sin(i * 0.9 - t * 4)
        let lit = energy
        let len = major ? 9 : 5
        if (busy) {
          // a comet sweeping the ring while WireGuard is working
          const head = (t * 0.9) % 1
          const dist = (i / TICKS - head + 1) % 1
          lit = energy * Math.max(0.12, 1 - dist * 2.4)
          len += 5 * Math.max(0, 1 - dist * 6)
        } else if (up) {
          len += (2 + level * 26) * Math.max(0, wave) + Math.sin(t * 1.4 + i * 0.05) * 1.2
        }

        const mix = (from: number, to: number): number => Math.round(from + (to - from) * lit)
        const alpha = (major ? 0.95 : 0.6) * (0.55 + 0.45 * lit)
        ctx.strokeStyle = `rgba(${mix(ir, r)},${mix(ig, g)},${mix(ib, b)},${alpha})`
        ctx.lineWidth = major ? 1.8 : 1.2
        const r0 = 112
        ctx.beginPath()
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
        ctx.lineTo(Math.cos(a) * (r0 + len), Math.sin(a) * (r0 + len))
        ctx.stroke()
      }

      ctx.strokeStyle = `rgba(${r},${g},${b},${0.08 + 0.22 * energy})`
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(0, 0, 102, 0, Math.PI * 2)
      ctx.stroke()

      if (!still) frame = requestAnimationFrame(draw)
    }

    frame = requestAnimationFrame(draw)
    // Without motion there is no loop, so redraw on a slow timer instead.
    const timer = still ? window.setInterval(() => draw(performance.now()), 1000) : 0
    return () => {
      cancelAnimationFrame(frame)
      clearInterval(timer)
    }
  }, [])

  const { state, disabled, onToggle } = props
  const busy = state === 'connecting' || state === 'disconnecting'
  return (
    <div className="dial" data-state={state}>
      <canvas ref={canvas} style={{ width: SIZE, height: SIZE }} />
      <button
        className="dial-button"
        onClick={onToggle}
        disabled={disabled || busy}
        aria-pressed={state === 'up'}
        aria-label={state === 'up' ? 'Disconnect tunnel' : 'Connect tunnel'}
      >
        <Icon name="power" size={38} />
      </button>
    </div>
  )
}
