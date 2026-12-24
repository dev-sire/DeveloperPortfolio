/*
 * Ground snow and snowballs, adapted from claude-snowroll (floor.js).
 *
 * MIT License
 * 
 * Copyright (c) 2026 Soheab
 * 
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * 
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * 
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
// claude-snowroll's own snow along the bottom of the page. Claude's browser snow has no floor (the desktop
// app does), so this draws one: a canvas placed right after Claude's snow canvas, in the same layer.
// It never takes clicks. Snow settles on it at a rate set by the falling snow, snowballs that drop
// off the text bar land on it, and dragging the mouse along it rolls a snowball of its own, using
// the same snowball settings as Claude's.
export function createSnowFloor(flakeCanvas, settings) {
  const abort = new AbortController();
  const COL = 3; // px per column
  const FILL_TIME = 90; // seconds to fill from empty at 1x speed and 100% flakes
  const CLUMPS = 45; // clumps of falling snow landing per second at 1x
  const CLUMP_WIDTH = 4; // columns either side of where a clump lands
  const SLOPE = 1.2; // px between neighbouring columns before snow slides down
  const SOFTEN = 7; // columns either side blended into the outline you see, so it reads as one smooth drift
  const GRAVITY = 1500; // px/s², for balls that roll off the end
  const IDLE_MELT = 8; // seconds before a ball nobody is pushing sinks back into the floor
  const KNOCK = 450; // px/s landing speed at which lumps start coming off a ball
  const SHATTER = 1500; // px/s landing speed that bursts a ball outright
  const MAX_BALLS = 12;
  // Measured from Claude's own snowballs on the text bar, so the floor's feel the same:
  const START_TRAVEL = 50; // px of sweeping through snow before a ball forms
  const START_AREA = 80; // px² a new ball starts at (about 10 px across), times Starting size
  const LAYER = 3.5; // px of snow picked up per px rolled, plus LAYER_PER_R × the radius
  const LAYER_PER_R = 0.07;
  const SLOW = 600; // px/s: as with Claude's, only a slow sweep rolls a ball; a quick one just pushes snow
  const BRUSH = 8; // px either side of the pointer that it pushes snow out of the way

  let tuning = settings;
  let canvas = null; // the floor's snow
  let ctx = null;
  let top = null; // balls and lumps, above everything
  let topCtx = null;
  let grain = null;
  let snow = new Float32Array(0); // px of snow in each column
  let shape = new Float32Array(0); // each column's share of the full depth, 0..1
  let level = new Float32Array(0); // the snow as drawn: `snow`, softened
  let balls = []; // the floor's snowballs: rolling, resting on the text bar, in the air or held
  let held = null; // the ball in your hand
  let falling = []; // balls that went off the end
  let lumps = []; // bits of snow knocked off a ball that hit the floor hard
  let last = 0; // last frame time
  let lastPointer = null;
  let travel = 0; // sideways movement through the snow before a ball forms
  let sweepSpeed = 0; // px/s, smoothed
  let frame = 0;
  let owed = 0; // clumps due but not landed yet
  const seed = Math.random() * 1000;

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const radiusOf = (area) => Math.sqrt(Math.max(0, area) / Math.PI);
  const depth = () => (tuning?.enabled && tuning.ground > 0 ? tuning.ground : 0);
  const rate = () => (tuning ? tuning.buildSpeed * (tuning.linkFlakes ? tuning.flakes / 100 : 1) : 0);
  // At low settings the drifts rise and fall; as the snow gets deeper they even out, so at the top
  // of the slider it can fill the whole screen.
  const cap = (i) => {
    const full = Math.min(1, depth() / Math.max(1, height()));
    const most = Math.min(height(), depth() * (shape[i] + (1 - shape[i]) * full));
    // Under the text bar and the buttons below it, the snow stops short of them.
    const zone = tuning?.clearBar === false ? null : keepClear();
    const x = i * COL;
    return zone && x > zone.left && x < zone.right ? Math.min(most, Math.max(0, height() - zone.bottom)) : most;
  };
  const maxArea = () => Math.PI * ((tuning?.maxBall ?? 65) / 2) ** 2;
  const height = () => canvas.clientHeight;
  const column = (x) => clamp(Math.round(x / COL), 0, snow.length - 1);
  const surface = (x) => height() - (level[column(x)] ?? snow[column(x)]);

  function safely(task) {
    try {
      return task();
    } catch {
      return undefined;
    }
  }

  // Smooth 1D value noise in 0..1.
  function noise(x) {
    const hash = (n) => {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return hash(i) * (1 - u) + hash(i + 1) * u;
  }

  // ---- where it goes ----
  // Solid blocks in the hero that balls can land and roll on.
  const ledges = () => Array.from(flakeCanvas.parentElement.querySelectorAll("[data-snow]"), (el) => el.getBoundingClientRect());

  function place() {
    const host = flakeCanvas;
    if (!canvas) {
      // The snow itself sits in Claude's snow layer, just above Claude's canvas.
      canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      canvas.dataset.snowroll = "floor";
      canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4";
      ctx = canvas.getContext("2d");
      // Balls go on a layer above the whole page, so nothing (the text bar included) hides them.
      // It only takes the pointer while it's over a ball, as Claude's snow does.
      top = document.createElement("canvas");
      top.setAttribute("aria-hidden", "true");
      top.dataset.snowroll = "balls";
      top.style.cssText = "position:fixed;pointer-events:none;z-index:60";
      topCtx = top.getContext("2d");
      top.addEventListener("pointerdown", (event) => safely(() => grab(event)));
      top.addEventListener("pointerup", (event) => safely(() => release(event)));
      top.addEventListener("pointercancel", (event) => safely(() => release(event)));
    }
    if (canvas.previousElementSibling !== host) host.after(canvas);
    if (!top.isConnected) document.body.append(top);
    fit();
    wake();
  }

  function fit() {
    const ratio = devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth));
    const tall = Math.max(1, Math.round(canvas.clientHeight));
    for (const c of [canvas, top]) {
      if (c.width !== Math.round(width * ratio) || c.height !== Math.round(tall * ratio)) {
        c.width = Math.round(width * ratio);
        c.height = Math.round(tall * ratio);
      }
    }
    // The ball layer lines up exactly with the floor's canvas.
    const r = canvas.getBoundingClientRect();
    Object.assign(top.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    const columns = Math.ceil(width / COL) + 1;
    if (shape.length === columns) return;
    const old = snow;
    shape = new Float32Array(columns);
    snow = new Float32Array(columns);
    level = new Float32Array(columns);
    for (let i = 0; i < columns; i++) {
      const x = i * COL;
      // Long, low drifts with smaller bumps on top, a little lower towards the ends.
      const edge = Math.min(1, (i / columns) * 12, ((columns - i) / columns) * 12);
      // Long, gentle swells, like the pile on the text bar.
      shape[i] = (0.45 + 0.45 * noise(seed + x / 420) + 0.1 * noise(seed * 2 + x / 160)) * (0.7 + 0.3 * edge);
      snow[i] = old.length ? old[Math.min(old.length - 1, Math.round((i / columns) * old.length))] : 0;
    }
  }

  // ---- snow arriving ----
  // Put `area` (px²) of snow around column `at`, filling hollows first. `over` lets it pile past full.
  function heap(at, area, width, over = 0) {
    let weight = 0;
    for (let d = -width; d <= width; d++) weight += 1 - Math.abs(d) / (width + 1);
    for (let d = -width; d <= width; d++) {
      const i = at + d;
      if (i < 0 || i >= snow.length) continue;
      const add = (area / COL) * ((1 - Math.abs(d) / (width + 1)) / weight);
      snow[i] = Math.min(Math.max(snow[i], cap(i) + over), snow[i] + add);
    }
  }

  // A clump of falling snow lands somewhere along the floor.
  // A clump that lands on a ball on the floor, or in your hand, sticks to it instead.
  function land(area) {
    const at = Math.floor(Math.random() * snow.length);
    const b = balls.find((ball) => !ball.gone && !ball.air && Math.abs(centre(ball).x - at * COL) < ball.r);
    if (b && tuning) {
      const stick = Math.min(area, Math.max(0, maxArea() - b.area));
      b.area += stick;
      b.r = radiusOf(b.area);
      area -= stick;
    }
    if (area > 0.5) heap(at, area, CLUMP_WIDTH);
  }

  // Snow on a steep edge slides down a little, so hollows and lumps soften. A ball holds back the
  // wall it's pushing against.
  function settle(seconds) {
    const k = Math.min(0.25, seconds * 3);
    const holds = balls.filter(onFloor).map((b) => [column(b.x), b.r / COL + 2]);
    let moved = false;
    for (let i = 1; i < snow.length; i++) {
      if (holds.some(([at, reach]) => Math.abs(i - at) < reach)) continue;
      const diff = snow[i] - snow[i - 1];
      const extra = Math.abs(diff) - SLOPE;
      if (extra > 0.05) {
        const move = Math.sign(diff) * extra * k;
        snow[i] -= move;
        snow[i - 1] += move;
        moved = true;
      }
    }
    return moved;
  }

  // ---- the floor's own snowballs ----
  const onFloor = (b) => !b.held && !b.air && !b.onBar;

  // Where a ball's centre is: on the snow while it rolls, wherever it is while held or in the air.
  function centre(b) {
    if (b.y !== undefined) return { x: b.x, y: b.y };
    return { x: b.x, y: surface(clamp(b.x, 0, canvas.clientWidth)) - b.r + Math.min(3, b.r * 0.2) };
  }

  // The ball under the pointer, if any; the one drawn on top wins.
  function ballAt(x, y) {
    for (let n = balls.length - 1; n >= 0; n--) {
      const c = centre(balls[n]);
      if (Math.hypot(x - c.x, y - c.y) <= balls[n].r + 4) return balls[n];
    }
    return null;
  }

  function newBall(fields) {
    const b = { vx: 0, vy: 0, spin: 0, idle: 0, damage: 0, ...fields };
    b.r = radiusOf(b.area);
    balls.push(b);
    return b;
  }

  function remove(b) {
    b.gone = true;
    if (held === b) {
      held = null;
      letGo();
    }
  }

  // While the pointer is over a ball, the ball layer takes it, so pressing picks the ball up.
  function hover(x, y) {
    const take = Boolean(held) || Boolean(ballAt(x, y));
    top.style.pointerEvents = take ? "auto" : "none";
    top.style.cursor = held ? "grabbing" : take ? "grab" : "";
  }

  function letGo() {
    top.style.pointerEvents = "none";
    top.style.cursor = "";
  }

  // The first ledge under `x` that is at or below `from`, in canvas px.
  function barTop(x, from = -Infinity) {
    const r = canvas.getBoundingClientRect();
    let best = null;
    for (const box of ledges()) {
      const y = box.top - r.top;
      if (x < box.left - r.left || x > box.right - r.left || y < from) continue;
      if (best === null || y < best) best = y;
    }
    return best;
  }

  function grab(event) {
    const r = canvas.getBoundingClientRect();
    const x = event.clientX - r.left;
    const y = event.clientY - r.top;
    const b = event.button === 0 ? ballAt(x, y) : null;
    if (!b) return;
    const c = centre(b);
    Object.assign(b, { held: true, air: false, onBar: false, y: c.y, grip: { x: x - c.x, y: y - c.y }, vx: 0, vy: 0, idle: 0, moved: event.timeStamp });
    held = b;
    balls.push(balls.splice(balls.indexOf(b), 1)[0]); // the one in your hand is drawn on top
    top.setPointerCapture(event.pointerId);
    event.preventDefault();
    hover(x, y);
    wake();
  }

  function drag(x, y, time) {
    const b = held;
    const seconds = clamp((time - b.moved) / 1000, 0.008, 0.1);
    const nx = x - b.grip.x;
    // It can go down into the snow (not below the bottom of the page), cutting its way through.
    const ny = Math.min(y - b.grip.y, height() - b.r);
    if (nx === b.x && ny === b.y) return; // the browser repeats the last position on release
    // Dragged along the floor, it picks up snow on the way, as Claude's do.
    // A shaky hand lifts it a few px now and then; that still counts as on the snow.
    const touching = ny + b.r >= surface(clamp(nx, 0, canvas.clientWidth)) - Math.max(8, b.r * 0.4);
    if (touching && tuning?.collect > 0 && !gather(b, b.x, nx)) return;
    plough(b.x, nx, ny, b.r, b);
    // Smoothed, so a flick at the end throws the ball the way it was going.
    b.vx = b.vx * 0.5 + ((nx - b.x) / seconds) * 0.5;
    b.vy = b.vy * 0.5 + ((ny - b.y) / seconds) * 0.5;
    b.spin += (nx - b.x) / b.r;
    b.x = nx;
    b.y = ny;
    b.moved = time;
    wake();
  }

  function release(event) {
    const b = held;
    if (!b) return;
    if (top.hasPointerCapture(event.pointerId)) top.releasePointerCapture(event.pointerId);
    held = null;
    b.held = false;
    b.air = true;
    if (event.timeStamp - b.moved > 120) b.vx = b.vy = 0; // held still, so it just drops
    b.vx = clamp(b.vx, -1500, 1500);
    b.vy = clamp(b.vy, -1500, 1500);
    travel = -40;
    letGo();
    wake();
  }

  // A thrown or dropped ball flies until it meets the text bar or the floor, then rolls from there.
  function fly(b, seconds) {
    const wasBottom = b.y + b.r;
    b.vy += GRAVITY * seconds;
    b.x += b.vx * seconds;
    b.y += b.vy * seconds;
    b.spin += (b.vx * seconds) / b.r;
    const w = canvas.clientWidth;
    if (b.x < -b.r || b.x > w + b.r) {
      falling.push({ ...b });
      remove(b);
      return;
    }
    const shelf = barTop(b.x, wasBottom - 2);
    const onShelf = shelf !== null && b.vy > 0 && wasBottom <= shelf + 2 && b.y + b.r >= shelf;
    const ground = onShelf ? shelf - b.r + 2 : surface(clamp(b.x, 0, w)) - b.r + Math.min(3, b.r * 0.2);
    if (!(b.y >= ground && b.vy > 0)) return;
    b.y = ground;
    if (!landed(b)) return;
    b.air = false;
    b.vx *= 0.6;
    b.vy = 0;
    b.idle = 0;
    if (onShelf) b.onBar = true; // resting on the text bar: it keeps its height and rolls along the top
    else b.y = undefined;
  }

  // What a landing does to the ball. Returns false if it burst or bounced back up.
  function landed(b) {
    const impact = b.vy;
    if (impact > SHATTER) {
      shatter(b);
      return false;
    }
    if (impact > KNOCK) {
      // A hard landing knocks lumps off and does some damage; enough knocks and it falls apart.
      const hit = (impact - KNOCK) / (SHATTER - KNOCK);
      b.damage += hit;
      const shed = b.area * Math.min(0.45, 0.06 + 0.3 * hit);
      spray(b.x, b.y + b.r * 0.6, shed, impact * 0.35, 0.5 + hit);
      b.area -= shed;
      b.r = radiusOf(b.area);
      if (b.damage >= 1 || b.r < 3) {
        shatter(b);
        return false;
      }
      b.vy = -impact * 0.28; // a small bounce
      b.vx *= 0.7;
      if (-b.vy > 120) return false;
    }
    return true;
  }

  // Rolling along the top of the text bar. Off the end, it drops.
  function rollOnBar(b, seconds) {
    b.x += b.vx * seconds;
    b.spin += (b.vx * seconds) / b.r;
    b.vx *= Math.exp(-seconds * 3);
    const shelf = barTop(b.x, b.y + b.r - 8);
    if (shelf === null || shelf > b.y + b.r + 8) {
      Object.assign(b, { onBar: false, air: true, vy: 0 });
      return;
    }
    b.y = shelf - b.r + 2; // follows the bar if the page moves
    if (Math.abs(b.vx) > 4) return;
    b.vx = 0;
    b.idle += seconds;
    if (b.idle > IDLE_MELT) {
      // Nowhere for its snow to go up here, so it just melts away.
      b.area -= Math.max(30, b.area) * seconds * 1.2;
      b.r = radiusOf(b.area);
      if (b.r < 2) remove(b);
    }
  }

  // Lumps of snow thrown up by a hard landing. They fly a little, then settle into the floor.
  function spray(x, y, area, speed, spread) {
    const count = clamp(Math.round(area / 50), 3, 16);
    for (let n = 0; n < count; n++) {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * spread;
      const v = speed * (0.4 + Math.random() * 0.8);
      const share = (area / count) * (0.6 + Math.random() * 0.8);
      lumps.push({ x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, area: share, r: Math.max(1.5, radiusOf(share) * 0.8) });
    }
  }

  // The whole ball bursts where it is.
  function shatter(b) {
    heap(column(b.x), b.area * 0.45, Math.max(4, Math.round((b.r * 1.8) / COL)), 6);
    spray(b.x, b.y ?? centre(b).y, b.area * 0.55, 380 + b.r * 4, 1.6);
    remove(b);
    travel = -40;
  }

  function stepLumps(seconds) {
    const w = canvas.clientWidth;
    for (const lump of lumps) {
      lump.vy += GRAVITY * seconds;
      lump.x += lump.vx * seconds;
      lump.y += lump.vy * seconds;
      const shelf = barTop(lump.x, lump.y - lump.vy * seconds - 2);
      if (lump.vy > 0 && shelf !== null && Math.abs(lump.y - shelf) < lump.vy * seconds + 2) {
        lump.done = true; // lands on the text bar and joins Claude's snow there
      } else if (lump.vy > 0 && lump.x >= 0 && lump.x <= w && lump.y >= surface(lump.x) - lump.r * 0.5) {
        heap(column(lump.x), lump.area, 2, 4);
        lump.done = true;
      } else if (lump.y > height() + 20) {
        lump.done = true;
      }
    }
    lumps = lumps.filter((lump) => !lump.done);
    return lumps.length > 0;
  }

  // Moving through the floor pushes whichever ball the pointer runs into, or starts a new one. As
  // with Claude's, the ball stays against the pointer and stops when it stops.
  function pointer(x, y, time) {
    if (held) return;
    const prev = lastPointer;
    lastPointer = { x, y, time };
    if (!prev || !tuning || tuning.collect <= 0) return;
    const rolling = balls.filter(onFloor);
    const h = height();
    const reach = Math.max(0, ...rolling.map((b) => b.r * 2));
    // Near the surface of the snow under the pointer, however deep it is there.
    const inBand = (p) => p.y > surface(clamp(p.x, 0, canvas.clientWidth)) - Math.max(10, reach) - 10 && p.y < h + 4;
    if (!inBand(prev) || !inBand(lastPointer)) {
      travel = 0;
      return;
    }
    const dx = x - prev.x;
    if (!dx) return;
    const dir = Math.sign(dx);
    const contactWith = (b) => {
      const behind = (b.x - prev.x) * dir > -b.r;
      const contact = (x + dir * b.r * 0.7 - b.x) * dir;
      return behind && contact > 0 && y > centre(b).y - b.r * 1.5 ? contact : 0;
    };

    const pushed = rolling.find((b) => contactWith(b) > 0);
    if (pushed) {
      travel = 0;
      roll(pushed, contactWith(pushed) * dir);
      if (!pushed.gone) pushed.vx = 0;
      wake();
      return true;
    }
    // Going over a ball, or just past one, never starts another; the count starts again after it.
    const near = (b) => !b.gone && Math.abs(b.x - x) < b.r * 2 + 30;
    if (balls.some(near)) {
      travel = 0;
      return;
    }
    // Smoothed, so one jumpy mouse event doesn't decide it.
    const seconds = clamp((time - prev.time) / 1000, 0.004, 0.1);
    sweepSpeed = sweepSpeed * 0.6 + (Math.abs(dx) / seconds) * 0.4;
    if (sweepSpeed > SLOW) {
      travel = 0;
      return;
    }
    travel += Math.abs(dx);
    if (travel < START_TRAVEL || snow[column(x)] < 1.5 || balls.length >= MAX_BALLS) return;
    travel = 0;
    // The new ball is made of the snow just swept, and sits in front of the pointer.
    const area = START_AREA * (tuning.startSize / 100) ** 2;
    const from = column(x - dir * START_TRAVEL);
    const to = column(x);
    const cols = Math.abs(to - from) + 1;
    for (let i = Math.min(from, to); i <= Math.max(from, to); i++) snow[i] = Math.max(0, snow[i] - area / COL / cols);
    newBall({ x: x + dir * radiusOf(area) * 0.7, area });
    wake();
  }

  // Like Claude's snow, the pointer pushes the snow it passes through out of the way: everything
  // above the pointer is cleared along its path and piled up just ahead, where it slides back down.
  // With `ball`, it's a held ball going through the snow: what it cuts out sticks to it first, as
  // much as Collects per roll and its biggest size allow, and the rest falls aside.
  function plough(x0, x1, y, brush = BRUSH, ball = null) {
    if (!tuning || !canvas) return;
    const h = height();
    const lo = Math.min(x0, x1) - brush;
    const hi = Math.max(x0, x1) + brush;
    let carried = 0;
    for (let i = column(lo); i <= column(hi); i++) {
      const x = i * COL;
      // The brush is round: deepest under the pointer, shallower at its edges.
      const off = x < Math.min(x0, x1) ? Math.min(x0, x1) - x : x > Math.max(x0, x1) ? x - Math.max(x0, x1) : 0;
      const reach = Math.sqrt(Math.max(0, brush * brush - off * off));
      const keep = Math.max(0, h - y - reach);
      if (snow[i] > keep) {
        carried += snow[i] - keep;
        snow[i] = keep;
      }
    }
    if (carried <= 0.05) return;
    let area = carried * COL;
    if (ball) {
      const stick = Math.min(area * (tuning.collect / 100), Math.max(0, maxArea() - ball.area));
      ball.area += stick;
      ball.r = radiusOf(ball.area);
      area -= stick;
    }
    if (area <= 0.5) return wake();
    const dir = Math.sign(x1 - x0);
    const spread = Math.max(3, Math.round(brush / COL / 2));
    if (dir) heap(column(x1 + dir * (brush + 6)), area, spread, depth() * 0.3 + 6);
    else {
      heap(column(x1 - brush - 6), area / 2, spread, depth() * 0.3 + 6);
      heap(column(x1 + brush + 6), area / 2, spread, depth() * 0.3 + 6);
    }
    wake();
  }

  // Pick up `collect` percent of the top layer of snow in every column a ball crosses from x0 to x1.
  // Returns false if that made it fall apart.
  function gather(b, x0, x1) {
    const share = tuning.collect / 100;
    const most = maxArea();
    const dir = Math.sign(x1 - x0);
    const from = Math.round(x0 / COL);
    const to = Math.round(x1 / COL);
    for (let i = from; dir && i !== to; i += dir) {
      const c = i + dir;
      if (c < 0 || c >= snow.length) continue;
      // Only the top layer sticks, so even deep snow takes a proper roll to make a big ball.
      const layer = Math.min(snow[c], LAYER + b.r * LAYER_PER_R);
      const taken = Math.min(layer * share, Math.max(0, most - b.area) / COL);
      snow[c] -= taken;
      b.area += taken * COL;
    }
    b.r = radiusOf(b.area);
    // In your hand it just stops growing; only a ball rolling on the floor falls apart.
    if (tuning.fallApart && !b.held && b.area >= most * 0.999) {
      breakUp(b);
      return false;
    }
    return true;
  }

  // Move a ball along the floor, gathering snow as it goes.
  function roll(b, dx) {
    const dir = Math.sign(dx);
    if (!gather(b, b.x, b.x + dx)) return;
    b.x += dx;
    b.spin += dx / b.r;
    b.idle = 0;
    if (b.x < -1 || b.x > canvas.clientWidth + 1) {
      falling.push({ ...b, y: surface(clamp(b.x, 0, canvas.clientWidth)) - b.r, vx: b.vx || dir * 60, vy: 0 });
      remove(b);
      travel = -40; // don't start another ball in the same sweep
    }
  }

  // At its biggest a ball collapses into a heap where it stands, as Claude's do.
  function breakUp(b) {
    heap(column(b.x), b.area, Math.max(4, Math.round((b.r * 1.8) / COL)), 8);
    remove(b);
    travel = -40;
  }

  // Return an abandoned ball's snow to the floor underneath it.
  function melt(b, seconds) {
    const amount = Math.min(b.area, Math.max(30, b.area) * seconds * 1.2);
    heap(column(b.x), amount, Math.max(4, Math.round((b.r * 1.6) / COL)), 4);
    b.area -= amount;
    b.r = radiusOf(b.area);
    if (b.r < 2) remove(b);
  }

  // Balls on the floor don't pass through each other: overlapping ones are nudged apart.
  function separate() {
    const rolling = balls.filter(onFloor).sort((a, b) => a.x - b.x);
    for (let n = 1; n < rolling.length; n++) {
      const a = rolling[n - 1];
      const b = rolling[n];
      const overlap = a.r + b.r - (b.x - a.x);
      if (overlap <= 0) continue;
      // The bigger ball gives way less.
      const share = b.area / (a.area + b.area);
      a.x -= overlap * share;
      b.x += overlap * (1 - share);
      const swap = (a.vx - b.vx) * 0.5;
      a.vx -= swap;
      b.vx += swap;
    }
  }

  function stepBalls(seconds) {
    for (const b of [...balls]) {
      if (b.gone || b.held) continue;
      if (b.air) fly(b, seconds);
      else if (b.onBar) rollOnBar(b, seconds);
      else if (Math.abs(b.vx) > 4) {
        b.vx *= Math.exp(-seconds * 5);
        roll(b, b.vx * seconds);
      } else {
        b.vx = 0;
        b.idle += seconds;
        if (b.idle > IDLE_MELT) melt(b, seconds);
      }
    }
    separate();
    balls = balls.filter((b) => !b.gone);
    for (const b of falling) {
      b.vy += GRAVITY * seconds;
      b.x += clamp(b.vx, -220, 220) * seconds;
      b.y += b.vy * seconds;
      b.spin += (b.vx * seconds) / b.r;
    }
    falling = falling.filter((b) => b.y - b.r < height());
    const flying = stepLumps(seconds);
    return balls.length > 0 || falling.length > 0 || flying;
  }

  // ---- drawing ----
  function makeGrain() {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 96;
    const g = tile.getContext("2d");
    for (let n = 0; n < 900; n++) {
      g.fillStyle = Math.random() < 0.5 ? "rgba(0,0,0,0.05)" : "rgba(255,255,255,0.35)";
      g.fillRect(Math.random() * 96, Math.random() * 96, 1, 1);
    }
    return ctx.createPattern(tile, "repeat");
  }

  function dark() {
    const [r = 0, g = 0, b = 0] = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) ?? []).map(Number);
    return 0.299 * r + 0.587 * g + 0.114 * b < 128;
  }

  function colours() {
    const night = dark();
    return {
      light: night ? "#f2f2f0" : "#ffffff",
      shade: night ? "#cfcfcc" : "#dfe5eb",
      edge: night ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.12)",
    };
  }

  // Two passes of a running average over SOFTEN columns each side: a smooth outline without
  // moving any snow.
  function soften() {
    if (level.length !== snow.length) level = new Float32Array(snow.length);
    let from = snow;
    for (let pass = 0; pass < 2; pass++) {
      const to = pass ? level : new Float32Array(snow.length);
      let sum = 0;
      let count = 0;
      for (let i = -SOFTEN; i < snow.length; i++) {
        const add = i + SOFTEN;
        if (add < snow.length) {
          sum += from[add];
          count++;
        }
        const drop = i - SOFTEN - 1;
        if (drop >= 0) {
          sum -= from[drop];
          count--;
        }
        if (i >= 0) to[i] = sum / count;
      }
      from = to;
    }
  }

  function draw() {
    soften();
    const ratio = canvas.width / Math.max(1, canvas.clientWidth);
    const w = canvas.clientWidth;
    const h = canvas.height / ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const look = colours();

    if (snow.some((s) => s > 0.3)) {
      ctx.beginPath();
      ctx.moveTo(0, h);
      let px = 0;
      let py = h - level[0];
      ctx.lineTo(px, py);
      for (let i = 1; i < snow.length; i++) {
        const x = i * COL;
        const y = h - level[i];
        ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
        px = x;
        py = y;
      }
      ctx.lineTo(w, py);
      ctx.lineTo(w, h);
      ctx.closePath();
      const fill = ctx.createLinearGradient(0, h - depth(), 0, h);
      fill.addColorStop(0, look.light);
      fill.addColorStop(1, look.shade);
      ctx.fillStyle = fill;
      ctx.fill();
      grain ??= makeGrain();
      ctx.fillStyle = grain;
      ctx.fill();
      ctx.strokeStyle = look.edge;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    // Balls and lumps, on the layer above the page.
    topCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    topCtx.clearRect(0, 0, w, h);
    for (const b of balls) {
      const c = centre(b);
      drawBall(c.x, c.y, b, look);
    }
    for (const b of falling) drawBall(b.x, b.y, b, look);
    topCtx.fillStyle = look.light;
    for (const lump of lumps) {
      topCtx.beginPath();
      topCtx.arc(lump.x, lump.y, lump.r, 0, Math.PI * 2);
      topCtx.fill();
    }
  }

  function drawBall(x, y, b, look) {
    const { r, spin } = b;
    const fill = topCtx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.05);
    fill.addColorStop(0, look.light);
    fill.addColorStop(0.6, look.light);
    fill.addColorStop(1, look.shade);
    topCtx.fillStyle = fill;
    topCtx.beginPath();
    topCtx.arc(x, y, r, 0, Math.PI * 2);
    topCtx.fill();
    topCtx.strokeStyle = look.edge;
    topCtx.lineWidth = 0.75;
    topCtx.stroke();
    if (r < 5) return;
    // Packed-snow creases that turn with the ball, so it reads as rolling.
    topCtx.lineCap = "round";
    topCtx.lineWidth = Math.max(1, r * 0.06);
    topCtx.strokeStyle = look.shade;
    for (const [angle, dist, length] of [[0, 0.68, 0.9], [2.3, 0.42, 1.1], [3.9, 0.72, 0.7], [5.2, 0.3, 0.8]]) {
      topCtx.beginPath();
      topCtx.arc(x, y, r * dist, spin + angle, spin + angle + length);
      topCtx.stroke();
    }
  }

  // ---- frames ----
  function wake() {
    if (!frame && canvas?.isConnected) frame = requestAnimationFrame(step);
  }

  function step(now) {
    frame = 0;
    if (!canvas?.isConnected) return;
    const seconds = Math.min(0.25, (now - (last || now)) / 1000);
    last = now;
    const speed = rate();
    let busy = false;

    let room = 0;
    for (let i = 0; i < snow.length; i++) {
      const most = cap(i);
      // Snow that is now over the limit (the bar moved, the window changed) sinks back down.
      if (snow[i] > most + 0.5) {
        snow[i] = Math.max(most, snow[i] - seconds * 300);
        busy = true;
      }
      room += Math.max(0, most - snow[i]);
    }
    if (speed > 0 && room > 0.5) {
      busy = true;
      let total = 0;
      for (let i = 0; i < snow.length; i++) total += cap(i);
      owed += seconds * speed * CLUMPS;
      // Deep snow takes longer: about FILL_TIME per 80 px.
      const fillTime = FILL_TIME * Math.max(1, depth() / 80);
      const area = ((total * COL) / fillTime / CLUMPS) * 1.6; // clumps landing on full spots are lost
      while (owed >= 1) {
        land(area);
        owed -= 1;
      }
    }
    if (stepBalls(seconds)) busy = true;
    if (settle(seconds)) busy = true;

    draw();
    if (busy) wake();
    else last = 0;
  }

  addEventListener(
    "pointermove",
    (event) => {
      if (!canvas?.isConnected || event.pointerType === "touch") return;
      const r = canvas.getBoundingClientRect();
      const x = event.clientX - r.left;
      const y = event.clientY - r.top;
      safely(() => {
        if (held) drag(x, y, event.timeStamp);
        else {
          const prev = lastPointer;
          const before = balls.length;
          if (!pointer(x, y, event.timeStamp) && prev && balls.length === before) plough(prev.x, x, y);
        }
        hover(x, y);
      });
    },
    { passive: true, capture: true, signal: abort.signal },
  );

  // Snow swept off a ledge: grow the ball being pushed there, or start one.
  function sweep(clientX, clientY, taken, dir) {
    if (!canvas || held) return;
    const r = canvas.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    let b = balls.find((ball) => ball.onBar && Math.abs(ball.x - x) < ball.r + 50);
    if (!b) {
      if (taken < 12 || balls.length >= MAX_BALLS) return;
      b = newBall({ x, y: y - 6, area: START_AREA, onBar: true });
    }
    b.area = Math.min(maxArea(), b.area + taken * 1.5);
    b.r = radiusOf(b.area);
    b.vx = clamp((x + dir * b.r - b.x) * 8, -260, 260);
    b.idle = 0;
    wake();
  }

  place();
  const timer = setInterval(() => safely(place), 1000);
  const refit = () => safely(() => canvas?.isConnected && (fit(), draw()));
  addEventListener("resize", refit, { signal: abort.signal });
  addEventListener("scroll", refit, { signal: abort.signal, passive: true });

  function destroy() {
    abort.abort();
    clearInterval(timer);
    cancelAnimationFrame(frame);
    canvas?.remove();
    top?.remove();
    canvas = null;
  }
  return { sweep, destroy };
}
