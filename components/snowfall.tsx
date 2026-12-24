'use client'

// Seasonal hero snow. To remove: delete this file, its import and <Snowfall /> line in hero.tsx,
// and (optionally) the data-snow attributes there. Snow settles on any element marked data-snow.
import { useEffect, useRef } from 'react'
import { createSnowFloor } from '@/lib/snow/floor'

const SNOW = {
  months: [12, 1, 2], // shows only in these months (visitor's clock)
  density: 12000, // one flake per this many square pixels; higher = less snow
  maxFlakes: 120,
  speed: [18, 48],
  radius: [0.8, 2.6],
  wind: 12,
  color: '242,239,235',
  pileStartDelay: 2500,
  pileRate: 1.1, // ledge build-up, px per second
  pileMax: 11,
  swipeRadius: 22,
}

// Ground snow and snowballs (lib/snow/floor.js).
const FLOOR = {
  enabled: true,
  ground: 96, // deepest the ground snow gets, px
  buildSpeed: 1,
  linkFlakes: false,
  flakes: 100,
  collect: 100, // how fast a ball grows, %
  startSize: 100,
  maxBall: 80, // px across
  fallApart: false,
  clearBar: false,
}

const BIN = 4 // pile resolution, px
const between = ([min, max]: number[]) => min + Math.random() * (max - min)

type Flake = { x: number; y: number; r: number; v: number; phase: number }
type Pile = { el: HTMLElement; bins: number[]; x: number; y: number; w: number }

export function Snowfall({ enabled = true }: { enabled?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    const host = canvas?.parentElement
    if (!canvas || !ctx || !host) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const inSeason = SNOW.months.includes(new Date().getMonth() + 1)
    const piles: Pile[] = Array.from(host.querySelectorAll<HTMLElement>('[data-snow]'), (el) => ({ el, bins: [], x: 0, y: 0, w: 0 }))
    let floor: ReturnType<typeof createSnowFloor> | null = null
    let flakes: Flake[] = []
    let width = 0
    let height = 0
    let frame = 0
    let last = 0
    let visible = true
    let running = false
    const startedAt = performance.now()
    let pointer: { x: number; y: number } | null = null

    // Surfaces move (parallax, resize, animations), so measure them every frame.
    const measure = () => {
      const base = canvas.getBoundingClientRect()
      for (const p of piles) {
        const box = p.el.getBoundingClientRect()
        p.x = box.left - base.left
        p.y = box.top - base.top
        p.w = box.width
        const n = Math.ceil(p.w / BIN)
        if (p.bins.length !== n) p.bins = new Array(n).fill(0)
      }
    }

    // Adds a soft mound centred on one bin.
    const deposit = (p: Pile, i: number, amount: number) => {
      for (let k = -3; k <= 3; k++) {
        const j = i + k
        if (j < 0 || j >= p.bins.length) continue
        // Thinner near the corners so the pile looks rounded.
        const cap = SNOW.pileMax * Math.min(1, 0.25 + Math.min(j, p.bins.length - 1 - j) / 5) * (0.72 + 0.18 * Math.sin(j * 0.55) + 0.1 * Math.sin(j * 1.7 + 2))
        p.bins[j] = Math.min(cap, p.bins[j] + amount * (1 - Math.abs(k) / 4))
      }
    }

    // Removes snow between two x positions and returns how much was taken.
    const scoop = (p: Pile, from: number, to: number) => {
      let taken = 0
      const a = Math.max(0, Math.floor((from - p.x) / BIN))
      const b = Math.min(p.bins.length - 1, Math.floor((to - p.x) / BIN))
      for (let i = a; i <= b; i++) { taken += p.bins[i]; p.bins[i] = 0 }
      return taken
    }

    // A mouse brushing a ledge scoops its snow into a ball.
    const onPointer = (e: PointerEvent) => {
      const base = canvas.getBoundingClientRect()
      const next = { x: e.clientX - base.left, y: e.clientY - base.top }
      const prev = pointer
      pointer = next
      if (!running || !prev || e.pointerType === 'touch') return
      for (const p of piles) {
        if (next.x < p.x || next.x > p.x + p.w || next.y < p.y - SNOW.pileMax - 20 || next.y > p.y + 14) continue
        const taken = scoop(p, Math.min(prev.x, next.x) - SNOW.swipeRadius, Math.max(prev.x, next.x) + SNOW.swipeRadius)
        floor?.sweep(e.clientX, base.top + p.y, taken, Math.sign(next.x - prev.x))
      }
    }

    const dot = (x: number, y: number, r: number, alpha: number) => {
      ctx.fillStyle = `rgba(${SNOW.color},${alpha})`
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }

    const draw = (now: number) => {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 0
      last = now
      ctx.clearRect(0, 0, width, height)
      measure()
      const piling = now - startedAt > SNOW.pileStartDelay

      for (const f of flakes) {
        const before = f.y
        f.y += f.v * dt
        f.x += Math.sin(now / 1800 + f.phase) * SNOW.wind * dt
        const hit = piling && piles.find((p) => before <= p.y && f.y > p.y && f.x > p.x && f.x < p.x + p.w)
        if (hit) deposit(hit, Math.floor((f.x - hit.x) / BIN), f.r)
        if (hit || f.y > height) { f.y = -f.r; f.x = Math.random() * width }
        dot(f.x, f.y, f.r, 0.2 + f.r / 5)
      }

      ctx.fillStyle = `rgb(${SNOW.color})`
      for (const p of piles) {
        if (!p.bins.length) continue
        // Steady build-up, so small surfaces like the button fill too.
        if (piling) {
          const drops = p.bins.length * dt * SNOW.pileRate / 2.5
          for (let d = Math.floor(drops + Math.random()); d > 0; d--) deposit(p, Math.floor(Math.random() * p.bins.length), 1)
        }
        ctx.beginPath()
        ctx.moveTo(p.x, p.y + 1)
        p.bins.forEach((h, i) => ctx.lineTo(Math.min(p.x + p.w, p.x + i * BIN + BIN / 2), p.y + 1 - h))
        ctx.lineTo(p.x + p.w, p.y + 1)
        ctx.fill()
      }

      frame = requestAnimationFrame(draw)
    }

    const sync = () => {
      cancelAnimationFrame(frame)
      last = 0
      pointer = null
      running = enabled && inSeason && visible && !reduced.matches
      if (running) {
        floor ??= createSnowFloor(canvas, FLOOR)
        frame = requestAnimationFrame(draw)
      } else {
        floor?.destroy()
        floor = null
        ctx.clearRect(0, 0, width, height)
      }
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = canvas.clientWidth
      height = canvas.clientHeight
      canvas.width = width * dpr
      canvas.height = height * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = Math.min(SNOW.maxFlakes, Math.round((width * height) / SNOW.density))
      flakes = Array.from({ length: count }, () => ({
        x: Math.random() * width, y: Math.random() * height,
        r: between(SNOW.radius), v: between(SNOW.speed), phase: Math.random() * Math.PI * 2,
      }))
    }

    const sizes = new ResizeObserver(resize)
    const view = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync() })
    resize()
    sizes.observe(canvas)
    view.observe(canvas)
    reduced.addEventListener('change', sync)
    window.addEventListener('pointermove', onPointer, { passive: true })
    sync()

    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      view.disconnect()
      reduced.removeEventListener('change', sync)
      window.removeEventListener('pointermove', onPointer)
      floor?.destroy()
    }
  }, [enabled])

  return <canvas ref={ref} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 4, pointerEvents: 'none' }} />
}
