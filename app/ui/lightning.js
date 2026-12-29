// A short discharge confined to the speed control. The steady particle flow
// is CSS-only, so there is no canvas or frame loop when the charge settles.
const clamp = x => Math.max(0, Math.min(1, x))
const random = () => Math.random() * 2 - 1

// Subdivide a channel with progressively smaller sideways offsets. Both
// contacts stay fixed, even when a return stroke chooses a new route.
function channel(path, x, y, endX, endY, roughness) {
  const dx = endX - x, dy = endY - y
  if (dx * dx + dy * dy < 19) {
    path.lineTo(endX, endY)
    return
  }
  const bend = random() * roughness
  const midX = x + dx * .5 + dy * bend
  const midY = y + dy * .5 - dx * bend
  channel(path, x, y, midX, midY, roughness)
  channel(path, midX, midY, endX, endY, roughness)
}

function filament(start, end, y, side) {
  const arc = new Path2D(), forks = new Path2D()
  let x = start, h = y
  arc.moveTo(x, h)
  const count = Math.ceil(Math.abs(end - start) / 17)
  for (let i = 1; i <= count; i++) {
    const t = i / count, next = start + (end - start) * t
    const height = i === count ? y : y + side * (7 + random() * 5)
    channel(arc, x, h, next, height, .31)
    if (i < count && Math.random() < .36) {
      forks.moveTo(next, height)
      channel(forks, next, height, next - 12 + random() * 7, y + side * (14 + random() * 2), .28)
    }
    x = next
    h = height
  }
  return { arc, forks }
}

export function discharge(panel, rail) {
  panel.querySelector('canvas')?.remove()
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  if (reduce.matches) return
  const canvas = document.createElement('canvas')
  canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const pad = 6, w = panel.clientWidth, h = panel.clientHeight
  const x = rail.offsetLeft, end = x + rail.clientWidth, y = rail.offsetTop + rail.offsetHeight / 2
  const scale = Math.min(2, devicePixelRatio)
  canvas.width = Math.ceil((w + pad * 2) * scale)
  canvas.height = Math.ceil((h + pad * 2) * scale)
  panel.append(canvas)
  ctx.scale(scale, scale)
  ctx.translate(pad, pad)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'miter'
  ctx.miterLimit = 2
  ctx.fillStyle = getComputedStyle(panel).getPropertyValue('--bolt').trim()
  const color = ctx.fillStyle // Canvas normalizes opaque sRGB theme colors to #rrggbb.
  const light = document.body.dataset.mode === 'light'
  const core = '#fff'
  function line(path, width, tint, alpha) {
    ctx.globalAlpha = clamp(alpha)
    ctx.strokeStyle = tint
    ctx.lineWidth = width
    ctx.stroke(path)
  }
  function flash(path, power, width) {
    line(path, width * 8, color, power * .06)
    line(path, width * 4, color, power * .19)
    line(path, width * 2.2, color, power * .85)
    line(path, width, core, power * (light ? .68 : 1))
  }
  function glow(cx, cy, radius, power) {
    const flare = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius)
    flare.addColorStop(0, core)
    flare.addColorStop(.33, color)
    flare.addColorStop(1, color + '00')
    ctx.globalAlpha = clamp(power)
    ctx.fillStyle = flare
    ctx.fillRect(cx - radius, cy - radius, 2 * radius, 2 * radius)
  }

  // Each impulse has a fast leader, several irregular return strokes and
  // a fading tail. Refresh geometry in short steps, brightness every frame.
  const pulses = [
    [115, 570, -1], [245, 420, 1], [640, 410, 1], [835, 640, -1],
    [950, 510, 1], [1490, 355, -1], [1700, 720, 1], [1870, 780, -1],
  ].map(([delay, life, side]) => ({ delay, life, side, next: 0 }))
  const embers = Array.from({ length: 48 }, (_, i) => ({
    delay: [140, 300, 930, 1100, 1780, 2020][i % 6] + Math.random() * 85,
    from: i % 2 ? x : end, vx: random() * 38, vy: random() * 17,
  }))
  function strike(pulse, time) {
    const age = time - pulse.delay
    if (age < 0 || age >= pulse.life) return 0
    const power = Math.pow(1 - age / pulse.life, 1.2)
    if (age >= pulse.next) {
      pulse.path = filament(end, x, y, pulse.side)
      pulse.next = age + 78 + random() * 31
    }
    const strength = power * (1.03 + .24 * Math.cos(age * .066))
    const head = end - (end - x + 5) * clamp(age / 90)
    ctx.save()
    ctx.beginPath()
    ctx.rect(head, y - 18, w, 36)
    ctx.clip()
    flash(pulse.path.arc, strength, 1.05)
    line(pulse.path.forks, 1.25, color, strength)
    line(pulse.path.forks, .55, core, strength * .75)
    ctx.restore()
    if (age < 140) glow(head, y, 13, .87 * clamp(1 - (age - 90) / 50))
    return strength
  }

  // A weaker surge splits at the contacts and follows the four edges
  // of this control, leaving the device list and text undisturbed.
  const edges = []
  for (const dir of [-1, 1]) {
    for (const side of [-1, 1]) {
      const start = side < 0 ? x : end, corner = side < 0 ? 0 : w
      const edge = dir < 0 ? -1 : h + 1
      const path = new Path2D()
      path.moveTo(start, y)
      channel(path, start, y, corner, y, .09)
      const height = Math.abs(edge - y) - 9
      for (let i = 0; i < height; i += 4)
        path.lineTo(corner + random() * 1.4, y + dir * Math.min(i + 4, height))
      path.quadraticCurveTo(corner, edge, corner - side * 9, edge)
      for (let i = 12; i < w / 2; i += 4)
        path.lineTo(corner - side * i, edge + random() * 1.55)
      path.lineTo(w / 2, edge)
      edges.push(path)
    }
  }
  function rim(age) {
    if (age < 0 || age > 840) return
    const power = Math.sin(Math.PI * age / 840)
    const reach = (x + h / 2 + w / 2) * age / 515
    ctx.save()
    // A moving window of light, brightest at the advancing tips.
    for (const edge of edges) {
      ctx.setLineDash([160, 1000])
      ctx.lineDashOffset = 160 - reach
      flash(edge, power * .69, .84)
      ctx.setLineDash([24, 1000])
      ctx.lineDashOffset = 24 - reach
      flash(edge, power, 1.15)
    }
    ctx.restore()
  }

  let start
  function frame(now) {
    start ??= now
    const time = now - start
    if (time >= 2650 || !canvas.isConnected || reduce.matches || !panel.clientWidth) {
      canvas.remove()
      return
    }
    ctx.clearRect(-pad, -pad, w + 2 * pad, h + 2 * pad)
    rim(time - 240)
    rim(time - 1210)
    let energy = 0
    for (const pulse of pulses) energy += strike(pulse, time)
    for (const p of embers) {
      const age = (time - p.delay) / 480
      if (age < 0 || age > 1) continue
      const u = 1 - (1 - age) ** 2
      const spark = new Path2D()
      const px = p.from + p.vx * u, py = y + p.vy * u + 3 * age ** 2
      spark.moveTo(px, py)
      spark.lineTo(px + p.vx * .12 * (1 - u), py + p.vy * .12 * (1 - u))
      line(spark, 1.35, color, 1 - age)
    }
    glow(end, y, 22, energy * .37)
    glow(end, y, 9, energy * .94)
    const ring = new Path2D()
    ring.arc(end, y, 11 + energy * 2, 0, 2 * Math.PI)
    flash(ring, energy * .53, .87)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
