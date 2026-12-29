// The knob sends eight short arcs down the rail. Each wave ends with
// a single, much faster discharge back to the knob.
const clamp = x => Math.max(0, Math.min(1, x))
const noise = () => Math.random() * 2 - 1

function scatter(points, x, y, amplitude) {
  const [a, b] = points.at(-1)
  const d = Math.hypot(x - a, y - b)
  if (d < 3) {
    points.push([x, y])
    return
  }
  const bend = noise() * Math.min(.31, amplitude / d)
  const mx = (a + x) / 2 + (y - b) * bend
  const my = (b + y) / 2 - (x - a) * bend
  scatter(points, mx, my, amplitude * .64)
  scatter(points, x, y, amplitude * .64)
}

function bolt({ from, to, height }, y) {
  const points = [[from, y]], branches = []
  const steps = Math.ceil(Math.abs(to - from) / 30)
  for (let i = 1; i <= steps; i++) {
    const offset = i === steps ? 0 : height * (.7 + noise() * .33)
    scatter(points, from + (to - from) * i / steps, y + offset, 5)
  }
  for (let i = 5; i < points.length - 2; i += 5 + Math.floor(Math.random() * 8)) {
    const tail = [points[i]]
    const tip = points[i][0] + Math.sign(to - from) * (4 + Math.random() * 19)
    const offset = Math.random() < .5 ? 0 : Math.sign(height) * (12 + Math.random() * 6)
    scatter(tail, tip, y + offset, 4)
    branches.push({ i, tail })
  }
  return { points, branches }
}

export function discharge(panel, rail) {
  panel.querySelector('.speedFlash')?.remove()
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const length = rail.clientWidth
  if (reduce.matches || !length) return
  const canvas = document.createElement('canvas')
  canvas.className = 'speedFlash'
  canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const pad = 6, w = panel.clientWidth, h = panel.clientHeight
  const left = rail.offsetLeft, right = left + length, y = rail.offsetTop + rail.offsetHeight / 2
  const scale = Math.min(3, devicePixelRatio)
  canvas.width = Math.ceil((w + 2 * pad) * scale)
  canvas.height = Math.ceil((h + 2 * pad) * scale)
  panel.append(canvas)
  ctx.scale(scale, scale)
  ctx.translate(pad, pad)
  ctx.lineCap = ctx.lineJoin = 'round'
  const dark = document.body.dataset.mode !== 'light'
  const crimson = dark && document.body.dataset.theme === 'Crimson'
  ctx.fillStyle = getComputedStyle(panel).getPropertyValue('--bolt').trim()
  const tint = ctx.fillStyle
  ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
  const strokes = [
    [10, crimson ? '#ec0f38' : tint, .069],
    [5, crimson ? '#ff2033' : tint, .21],
    [2.25, crimson ? '#ff5267' : tint, .82],
    [1, crimson ? '#fff8ec' : '#fff', dark ? 1 : .96],
  ]
  // Reuse a single radial texture for every advancing tip and contact.
  const flare = document.createElement('canvas')
  flare.width = flare.height = 120
  const brush = flare.getContext('2d')
  if (!brush) return canvas.remove()
  const gradient = brush.createRadialGradient(60, 60, 0, 60, 60, 60)
  gradient.addColorStop(0, crimson ? '#fff9ec' : '#fff')
  gradient.addColorStop(.12, crimson ? '#ffc6bb' : '#ffffffbc')
  gradient.addColorStop(.27, crimson ? '#ff4352' : tint)
  gradient.addColorStop(.6, crimson ? '#e4163860' : tint + '60')
  gradient.addColorStop(1, crimson ? '#cf002000' : tint + '00')
  brush.fillStyle = gradient
  brush.fillRect(0, 0, 120, 120)
  function glow(x, cy, radius, power, aspect = 1) {
    // On paper backgrounds, keep the diffuse halo behind the white tip.
    ctx.globalAlpha = clamp(power * (dark || aspect > 1 ? 1 : .38))
    const rx = radius * aspect
    ctx.drawImage(flare, x - rx, cy - radius, rx * 2, radius * 2)
  }
  function draw(points, last, power, size) {
    if (last < 1 || power <= .01) return
    ctx.beginPath()
    ctx.moveTo(...points[0])
    for (let i = 1; i <= last; i++) ctx.lineTo(...points[i])
    for (const [width, color, alpha] of strokes) {
      ctx.strokeStyle = color
      ctx.lineWidth = width * size
      ctx.globalAlpha = clamp(power * alpha)
      ctx.stroke()
    }
  }

  const bursts = [], sparks = []
  function add(at, from, to, height, duration, life, width) {
    bursts.push({ at, from, to, height, duration, life, width })
    for (let i = 0; i < 4; i++) sparks.push({
      at: at + duration + Math.random() * 45, x: to,
      vx: noise() * 38, vy: noise() * 18, life: 150 + Math.random() * 280,
    })
  }
  const step = length / 8
  for (const [i, start] of [0, 890, 2070, 2760].entries()) {
    for (let j = 0; j < 8; j++) {
      const x = right - step * j, side = j % 2 ? 1 : -1
      add(start + j * 57, x, x - step - Math.random() * 18, side * 10, 55, 257, .82)
      add(start + j * 57 + 25, x - step, x, -side * 8, 50, 215, .61)
    }
    add(start + 445, left, right, i % 2 ? 8 : -8, 85, 345, 1.02)
  }
  const end = Math.max(...sparks.map(s => s.at + s.life), ...bursts.map(b => b.at + b.duration + b.life))
  let start
  function frame(now) {
    // Let the knob settle at Instant before the first arc.
    start ??= now + 145
    const time = now - start
    if (!canvas.isConnected || reduce.matches || time >= end || rail.clientWidth !== length) {
      canvas.remove()
      return
    }
    ctx.clearRect(-pad, -pad, w + 2 * pad, h + 2 * pad)
    for (const b of bursts) {
      const age = time - b.at
      if (age < 0 || age > b.duration + b.life) continue
      const fade = clamp((age - b.duration) / b.life)
      const power = (1 - fade) ** 1.65 * (.92 + .18 * Math.cos(age * .075) + .22 * Math.cos(age * .043))
      // Keep a continuous leader, then change the path in short, irregular flashes.
      const index = Math.min(6, Math.floor(fade * 8))
      if (b.index !== index) {
        b.path = bolt(b, y)
        b.index = index
      }
      const { points, branches } = b.path
      const head = Math.round(clamp(age / b.duration) * (points.length - 1))
      for (const { i, tail } of branches)
        if (i < head) draw(tail, Math.min(tail.length - 1, head - i), power * .73, .49)
      draw(points, head, power, b.width)
      const [x, cy] = points[head]
      glow(x, cy, 15, power * .65)
      if (age >= b.duration) glow(b.to, y, 20, power * .38)
      glow(x, cy, 1.65, power, 6)
    }
    for (const s of sparks) {
      const t = (time - s.at) / s.life
      if (t < 0 || t > 1) continue
      const x = s.x + s.vx * t, cy = y + s.vy * t + 4 * t * t
      draw([[x, cy], [x - s.vx * .058, cy - s.vy * .05]], 1, (1 - t) ** 2, .58)
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
