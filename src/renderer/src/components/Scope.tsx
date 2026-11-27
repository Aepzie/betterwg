import { useEffect, useRef } from 'react'
import { bytes } from '../format'
import { HISTORY, type Sample } from '../useTelemetry'

const HEIGHT = 132

/** Rounds a rate up to 1, 2 or 5 times a power of 1024-ish, for a calm axis. */
function ceiling(max: number): number {
  let unit = 1024
  while (unit * 1000 < max) unit *= 1024
  for (const step of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]) if (unit * step >= max) return unit * step
  return max
}

/** Download as a filled area, upload as a line on top. Newest sample on the right. */
export function Scope({ samples }: { samples: Sample[] }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const data = useRef(samples)
  data.current = samples

  useEffect(() => {
    const el = canvas.current!
    const ctx = el.getContext('2d')!

    const draw = (): void => {
      const dpr = window.devicePixelRatio || 1
      const w = el.clientWidth
      if (el.width !== w * dpr) {
        el.width = w * dpr
        el.height = HEIGHT * dpr
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, HEIGHT)

      const s = data.current
      const top = ceiling(Math.max(8 * 1024, ...s.map((p) => Math.max(p.rx, p.tx))))
      const x = (i: number): number => w - (s.length - 1 - i) * (w / (HISTORY - 1))
      const y = (v: number): number => HEIGHT - 1 - (v / top) * (HEIGHT - 18)

      ctx.lineWidth = 1
      ctx.strokeStyle = 'rgba(255,255,255,0.06)'
      for (const frac of [0.5, 1]) {
        ctx.beginPath()
        ctx.moveTo(0, Math.round(y(top * frac)) + 0.5)
        ctx.lineTo(w, Math.round(y(top * frac)) + 0.5)
        ctx.stroke()
      }
      const [n, unit] = bytes(top)
      ctx.fillStyle = 'rgba(237,237,232,0.4)'
      ctx.font = '10.5px "Geist Mono Variable", monospace'
      ctx.fillText(`${n} ${unit}/s`, 20, 11)

      if (s.length < 2) return
      const trace = (pick: (p: Sample) => number): void => {
        ctx.beginPath()
        s.forEach((p, i) => (i ? ctx.lineTo(x(i), y(pick(p))) : ctx.moveTo(x(i), y(pick(p)))))
      }

      trace((p) => p.rx)
      ctx.lineTo(w, HEIGHT)
      ctx.lineTo(x(0), HEIGHT)
      ctx.closePath()
      const fill = ctx.createLinearGradient(0, 0, 0, HEIGHT)
      fill.addColorStop(0, 'rgba(198,255,58,0.30)')
      fill.addColorStop(1, 'rgba(198,255,58,0)')
      ctx.fillStyle = fill
      ctx.fill()

      ctx.lineJoin = 'round'
      trace((p) => p.rx)
      ctx.strokeStyle = '#c6ff3a'
      ctx.lineWidth = 1.6
      ctx.stroke()

      trace((p) => p.tx)
      ctx.strokeStyle = 'rgba(237,237,232,0.75)'
      ctx.lineWidth = 1.2
      ctx.stroke()
    }

    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(el)
    const timer = window.setInterval(draw, 500)
    return () => {
      observer.disconnect()
      clearInterval(timer)
    }
  }, [])

  return <canvas ref={canvas} className="scope" style={{ height: HEIGHT }} role="img" aria-label="Throughput history" />
}
