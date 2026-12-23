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
  groundMax: 96, // deepest the snow at the bottom of the hero gets, px
  groundRate: 1.5, // ground build-up, px per second
  ballMax: 34, // biggest snowball radius, px
  throwBreak: 900, // impact speed (px/s) that shatters a thrown ball
  scrollShake: 45, // px scrolled in one step that knocks all the snow off
}

const BIN = 4 // pile resolution, px
const between = ([min, max]: number[]) => min + Math.random() * (max - min)

type Flake = { x: number; y: number; r: number; v: number; phase: number }
type Pile = { el: HTMLElement | null; max: number; rate: number; bins: number[]; x: number; y: number; w: number }
type Ball = { x: number; y: number; r: number; vx: number; vy: number }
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
    const piles: Pile[] = Array.from(host.querySelectorAll<HTMLElement>('[data-snow]'), (el) => ({ el, max: SNOW.pileMax, rate: SNOW.pileRate, bins: [], x: 0, y: 0, w: 0 }))
    // The bottom of the hero is one more surface, just much deeper.
    piles.push({ el: null, max: SNOW.groundMax, rate: SNOW.groundRate, bins: [], x: 0, y: 0, w: 0 })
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
    let follower: Ball | null = null // rolls after the cursor
    let held: Ball | null = null // grabbed, waiting to be thrown
    let trail: { x: number; y: number; t: number }[] = []
    let swallowClick = false

    // Surfaces move (parallax, resize, animations), so measure them every frame.
    const measure = () => {
      const base = canvas.getBoundingClientRect()
      for (const p of piles) {
        const box = p.el?.getBoundingClientRect()
        p.x = box ? box.left - base.left : 0
        p.y = box ? box.top - base.top : height
        p.w = box ? box.width : width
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
        const cap = p.max * Math.min(1, 0.25 + Math.min(j, p.bins.length - 1 - j) / 5) * (p.el ? 0.72 + 0.18 * Math.sin(j * 0.55) + 0.1 * Math.sin(j * 1.7 + 2) : 0.83 + 0.12 * Math.sin(j * 0.06) + 0.05 * Math.sin(j * 0.17 + 2))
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

    const grow = (b: Ball, taken: number) => { b.r = Math.min(SNOW.ballMax, Math.sqrt(b.r * b.r + taken * 0.12)) }

    const addBall = (x: number, y: number, r: number, vx = 0) => {
      if (balls.length >= 12) balls.shift()
      const ball = { x, y, r, vx, vy: 0 }
      balls.push(ball)
      return ball
    }

    const local = (clientX: number, clientY: number) => {
      const base = canvas.getBoundingClientRect()
      return { x: clientX - base.left, y: clientY - base.top, t: performance.now() }
    }

    // Is the cursor brushing the snow on this surface?
    const over = (p: Pile, at: { x: number; y: number }) =>
      at.x >= p.x && at.x <= p.x + p.w && at.y >= p.y - p.max - 20 && at.y <= p.y + (p.el ? 14 : 0)

    const move = (clientX: number, clientY: number) => {
      const next = local(clientX, clientY)
      const prev = pointer
      pointer = next
      trail = [...trail.filter((s) => next.t - s.t < 100), next]
      if (!running || held || !prev) return
      for (const p of piles) {
        if (!over(p, next)) continue
        const taken = scoop(p, Math.min(prev.x, next.x) - SNOW.swipeRadius, Math.max(prev.x, next.x) + SNOW.swipeRadius)
        if (!follower || !balls.includes(follower)) {
          if (taken < 4) continue
          follower = addBall(next.x, p.y - 5, 5)
        }
        grow(follower, taken)
      }
    }

    const grab = (clientX: number, clientY: number) => {
      if (!running) return false
      const at = local(clientX, clientY)
      const ball = balls.find((b) => Math.hypot(b.x - at.x, b.y - at.y) < b.r + 14)
      if (!ball) return false
      held = ball
      follower = null
      pointer = at
      trail = [at]
      host.style.userSelect = 'none'
      document.body.style.cursor = 'grabbing'
      return true
    }

    const release = () => {
      if (!held) return
      const first = trail[0]
      const end = trail[trail.length - 1]
      const span = first && end ? (end.t - first.t) / 1000 : 0
      const stale = !end || performance.now() - end.t > 80
      const clamp = (v: number) => Math.max(-1800, Math.min(1800, v))
      held.vx = span && !stale ? clamp((end.x - first.x) / span) : 0
      held.vy = span && !stale ? clamp((end.y - first.y) / span) : 0
      held = null
      host.style.userSelect = ''
      document.body.style.cursor = ''
    }

    const onDown = (e: PointerEvent) => {
      swallowClick = false
      if (e.button !== 0 || !grab(e.clientX, e.clientY)) return
      swallowClick = true
      e.preventDefault()
    }
    // Grabbing a ball that sits over a link or button must not also click it.
    const onClick = (e: MouseEvent) => {
      if (!swallowClick) return
      swallowClick = false
      e.preventDefault()
      e.stopPropagation()
    }
    const onPointer = (e: PointerEvent) => { if (e.pointerType !== 'touch') move(e.clientX, e.clientY) }
    const onUp = (e: PointerEvent) => { if (e.pointerType !== 'touch') release() }
    // Touch: the page keeps scrolling unless the finger is holding a ball.
    const onTouchStart = (e: TouchEvent) => { pointer = null; grab(e.touches[0].clientX, e.touches[0].clientY) }
    const onTouch = (e: TouchEvent) => {
      if (held && e.cancelable) e.preventDefault()
      move(e.touches[0].clientX, e.touches[0].clientY)
    }
    const onTouchEnd = () => { release(); pointer = null }

    const onScroll = () => {
      const delta = Math.abs(window.scrollY - scrollY)
      scrollY = window.scrollY
      if (!running || delta < SNOW.scrollShake) return
      measure()
      for (const p of piles) {
        if (!p.el) continue
        const mid = p.x + p.w / 2
        const left = scoop(p, p.x, mid)
        const right = scoop(p, mid, p.x + p.w)
        if (left > 6) addBall(p.x + 6, p.y - 6, 6, -130)
        if (right > 6) addBall(p.x + p.w - 6, p.y - 6, 6, 130)
      }
    }

    const burst = (b: Ball) => {
      for (let i = 0; i < 6 + b.r / 2; i++) puffs.push({ x: b.x, y: b.y, vx: between([-160, 160]), vy: between([-220, 40]), life: 1 })
    }

    // Moves one ball; returns false when it shatters.
    const step = (b: Ball, dt: number) => {
      if (b === held) {
        if (pointer) { b.x = pointer.x; b.y = pointer.y }
        return true
      }
      const under = b.y + b.r
      const floor = piles.find((p) => b.x >= p.x && b.x <= p.x + p.w && under <= p.y + 8 && (p.el ? under >= p.y - 8 : under >= p.y - 1))
      if (b === follower && pointer && floor) {
        // Chase the cursor; heavier balls lag a little more.
        b.vx += ((pointer.x - b.x) * (9 - b.r / 8) - b.vx) * Math.min(1, dt * 10)
      }
      b.vy += 900 * dt
      const before = b.y + b.r
      b.x += b.vx * dt
      b.y += b.vy * dt
      if (b.x < b.r || b.x > width - b.r) {
        b.x = Math.max(b.r, Math.min(width - b.r, b.x))
        b.vx *= -0.5
      }
      const land = piles.find((p) => b.vy >= 0 && b.x >= p.x && b.x <= p.x + p.w && before <= p.y + 8 && b.y + b.r >= p.y)
      if (land) {
        if (Math.hypot(b.vx, b.vy) > SNOW.throwBreak) { burst(b); return false }
        b.y = land.y - b.r
        b.vy = 0
        if (b !== follower) b.vx *= Math.max(0, 1 - dt * 1.8)
        if (Math.abs(b.vx) > 8) grow(b, scoop(land, b.x - b.r, b.x + b.r))
      }
      return true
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
        if (!hit && piling && f.y > height) deposit(piles[piles.length - 1], Math.floor(f.x / BIN), f.r)
        if (hit || f.y > height) { f.y = -f.r; f.x = Math.random() * width }
        dot(f.x, f.y, f.r, 0.2 + f.r / 5)
      }

      ctx.fillStyle = `rgb(${SNOW.color})`
      for (const p of piles) {
        if (!p.bins.length) continue
        // Steady build-up, so small surfaces like the button fill too.
        if (piling) {
          const drops = p.bins.length * dt * p.rate / 2.5
          for (let d = Math.floor(drops + Math.random()); d > 0; d--) deposit(p, Math.floor(Math.random() * p.bins.length), 1)
        }
        ctx.beginPath()
        ctx.moveTo(p.x, p.y + 1)
        p.bins.forEach((h, i) => {
          // The deep ground snow is averaged over neighbours so it reads as drifts, not spikes.
          const near = p.el ? [h] : p.bins.slice(Math.max(0, i - 4), i + 5)
          const top = near.reduce((sum, v) => sum + v, 0) / near.length
          ctx.lineTo(Math.min(p.x + p.w, p.x + i * BIN + BIN / 2), p.y + 1 - top)
        })
        ctx.lineTo(p.x + p.w, p.y + 1)
        ctx.fill()
      }

      balls = balls.filter((b) => {
        if (!step(b, dt)) return false
        dot(b.x, b.y, b.r, 1)
        ctx.strokeStyle = 'rgba(9,9,9,.25)'
        ctx.stroke()
        return true
      })
      if (!held) document.body.style.cursor = pointer && balls.some((b) => Math.hypot(b.x - pointer!.x, b.y - pointer!.y) < b.r + 14) ? 'grab' : ''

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
      release()
      pointer = null
      document.body.style.cursor = ''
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
      balls = []
      follower = held = null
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
    window.addEventListener('pointerdown', onDown, { passive: false })
    window.addEventListener('pointerup', onUp, { passive: true })
    window.addEventListener('pointercancel', onUp, { passive: true })
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchEnd, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('touchmove', onTouch, { passive: false })
    window.addEventListener('click', onClick, true)
    sync()

    return () => {
      cancelAnimationFrame(frame)
      sizes.disconnect()
      view.disconnect()
      reduced.removeEventListener('change', sync)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchEnd)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('touchmove', onTouch)
      window.removeEventListener('click', onClick, true)
      host.style.userSelect = ''
      document.body.style.cursor = ''
    }
  }, [enabled])

  return <canvas ref={ref} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 4, pointerEvents: 'none' }} />
}
