'use client'

// Seasonal hero snow. To remove: delete this file, its import and <Snowfall /> line in hero.tsx,
// and (optionally) the data-snow attributes there. Snow settles on any element marked data-snow.
import { useEffect, useRef } from 'react'

const SNOW = {
  months: [12, 1, 2], // shows only in these months (visitor's clock)
  density: 12000, // one flake per this many square pixels; higher = less snow
  maxFlakes: 120,
  speed: [18, 48], // fall speed, px per second
  radius: [0.8, 2.6],
  wind: 12, // sideways sway, px per second
  color: '242,239,235',
  pileStartDelay: 2500, // ms, lets the hero entrance animation finish
  pileRate: 1.1, // how fast piles build, px of depth per second
  pileMax: 11, // deepest a pile gets, px
  swipeRadius: 22, // how much snow one swipe scoops, px either side
  scrollShake: 45, // px scrolled in one step that knocks all the snow off
}

const BIN = 4 // pile resolution, px
const between = ([min, max]: number[]) => min + Math.random() * (max - min)

type Flake = { x: number; y: number; r: number; v: number; phase: number }
type Pile = { el: HTMLElement; bins: number[]; x: number; y: number; w: number }
type Ball = { x: number; y: number; r: number; vx: number; vy: number; pile: Pile | null }
type Puff = { x: number; y: number; vx: number; vy: number; life: number }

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
    let flakes: Flake[] = []
    let balls: Ball[] = []
    let puffs: Puff[] = []
    let width = 0
    let height = 0
    let frame = 0
    let last = 0
    let visible = true
    let running = false
    const startedAt = performance.now()
    let pointer: { x: number; y: number } | null = null
    let scrollY = window.scrollY

    // Surfaces move (parallax, resize, animations), so measure them every frame.
    const measure = () => {
      const base = canvas.getBoundingClientRect()
      for (const p of piles) {
        const box = p.el.getBoundingClientRect()
        p.x = box.left - base.left
        p.y = box.top - base.top
        p.w = box.width
        const n = Math.ceil(box.width / BIN)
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

    const throwBall = (p: Pile, x: number, dir: number, taken: number) => {
      if (taken < 6 || balls.length > 14) return
      const r = Math.min(13, 2.5 + Math.sqrt(taken) * 0.55)
      balls.push({ x, y: p.y - r, r, vx: dir * between([110, 170]), vy: 0, pile: p })
    }

    const swipe = (clientX: number, clientY: number) => {
      const base = canvas.getBoundingClientRect()
      const next = { x: clientX - base.left, y: clientY - base.top }
      const prev = pointer
      pointer = next
      if (!running || !prev) return
      const dir = Math.sign(next.x - prev.x)
      const lo = Math.min(prev.x, next.x)
      const hi = Math.max(prev.x, next.x)
      for (const p of piles) {
        if (next.y < p.y - SNOW.pileMax - 16 || next.y > p.y + 14) continue
        if (hi < p.x || lo > p.x + p.w) continue
        const side = dir || (next.x < p.x + p.w / 2 ? -1 : 1)
        const taken = scoop(p, lo - SNOW.swipeRadius, hi + SNOW.swipeRadius)
        const rolling = balls.find((ball) => ball.pile === p && Math.abs(ball.x - next.x) < 280)
        if (rolling) rolling.r = Math.min(13, Math.sqrt(rolling.r * rolling.r + taken * 0.3))
        else throwBall(p, next.x, side, taken)
      }
    }

    const onPointer = (e: PointerEvent) => { if (e.pointerType !== 'touch') swipe(e.clientX, e.clientY) }
    const onTouch = (e: TouchEvent) => swipe(e.touches[0].clientX, e.touches[0].clientY)
    const onTouchEnd = () => { pointer = null }

    const onScroll = () => {
      const delta = Math.abs(window.scrollY - scrollY)
      scrollY = window.scrollY
      if (!running || delta < SNOW.scrollShake) return
      measure()
      for (const p of piles) {
        const mid = p.x + p.w / 2
        const left = scoop(p, p.x, mid)
        const right = scoop(p, mid, p.x + p.w)
        throwBall(p, p.x + p.w * 0.2, -1, left)
        throwBall(p, p.x + p.w * 0.8, 1, right)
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
        if (hit || f.y > height + f.r) { f.y = -f.r; f.x = Math.random() * width }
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

      balls = balls.filter((b) => {
        b.x += b.vx * dt
        const p = b.pile
        if (p && b.x > p.x && b.x < p.x + p.w) {
          // Rolling along the top, growing as it picks up snow.
          b.r = Math.min(13, Math.sqrt(b.r * b.r + scoop(p, b.x - b.r, b.x + b.r) * 0.3))
          b.y = p.y - b.r
        } else {
          b.pile = null
          b.vy += 900 * dt
          b.y += b.vy * dt
        }
        dot(b.x, b.y, b.r, 1)
        if (b.y < height - b.r) return true
        for (let i = 0; i < 10; i++) puffs.push({ x: b.x, y: height - 2, vx: between([-90, 90]), vy: -between([40, 160]), life: 1 })
        return false
      })

      puffs = puffs.filter((s) => {
        s.vy += 500 * dt
        s.x += s.vx * dt
        s.y += s.vy * dt
        s.life -= dt * 1.6
        if (s.life <= 0) return false
        dot(s.x, s.y, 1.8, s.life)
        return true
      })

      frame = requestAnimationFrame(draw)
    }

    const sync = () => {
      cancelAnimationFrame(frame)
      last = 0
      pointer = null
      running = enabled && inSeason && visible && !reduced.matches
      if (running) frame = requestAnimationFrame(draw)
      else ctx.clearRect(0, 0, width, height)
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
    window.addEventListener('touchmove', onTouch, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    sync()

    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      view.disconnect()
      reduced.removeEventListener('change', sync)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('touchmove', onTouch)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('scroll', onScroll)
    }
  }, [enabled])

  return <canvas ref={ref} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 4, pointerEvents: 'none' }} />
}
