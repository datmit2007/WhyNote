import { stroke } from './ink.js'
const dist = ([x, y], [u, v]) => Math.hypot(x - u, y - v)
function gap([x, y], [a, b], [c, d]) {
  const u = c - a,
    v = d - b,
    t = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v || 1)))
  return Math.hypot(x - a - t * u, y - b - t * v)
}
function path(points) {
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity
  for (const [u, v] of points) {
    x = Math.min(x, u)
    y = Math.min(y, v)
    r = Math.max(r, u)
    b = Math.max(b, v)
  }
  return { x, y, w: r - x, h: b - y, d: stroke(points, x, y, 'raw') }
}
export function recognize(points, scale) {
  const { x, y, w, h } = path(points),
    a = points[0],
    b = points.at(-1),
    len = dist(a, b)
  if (Math.max(w, h) * scale < 16) return
  // Sample by distance, so a slow corner doesn't dominate the fit.
  const samples = []
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1],
      q = points[i],
      d = dist(p, q)
    total += d
    const n = Math.ceil((d * scale) / 3)
    for (let j = 0; j < n; j++)
      samples.push([p[0] + ((q[0] - p[0]) * j) / n, p[1] + ((q[1] - p[1]) * j) / n])
  }
  samples.push(b)
  const line = () => {
    if (
      len * scale < 22 ||
      total >= 1.19 * len ||
      !samples.every((p) => gap(p, a, b) < Math.max(3 / scale, len * 0.052))
    )
      return
    const end = [...b]
    if (w < len * 0.07) end[0] = a[0]
    if (h < len * 0.07) end[1] = a[1]
    return { ...path([a, end]), handle: { start: a, end } }
  }
  const m = Math.min(w, h)
  if (m * scale < 12) return line()
  if (len < 0.28 * Math.max(w, h) && total > 1.29 * (w + h) && total < 2.38 * (w + h)) {
    const corners = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ]
    if (
      corners.every((c) => samples.some((p) => dist(p, c) < 0.16 * m)) &&
      samples.every(([u, v]) => Math.min(u - x, v - y, x + w - u, y + h - v) < 0.14 * m)
    )
      return { ...path(corners), d: path(corners).d + 'Z', handle: { corners } }
  }
  // Allow a gap or a small overlap. Measure the whole loop rather than vetoing a single shaky point.
  if (
    Math.max(w, h) < 1.55 * m &&
    len < 0.51 * Math.max(w, h) &&
    total > 1.18 * (w + h) &&
    total < 2.55 * (w + h)
  ) {
    let error = 0,
      turn = 0,
      previous
    for (const [u, v] of samples) {
      const dx = (2 * (u - x)) / w - 1,
        dy = (2 * (v - y)) / h - 1
      const angle = Math.atan2(dy, dx)
      if (previous !== undefined)
        turn += Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous))
      previous = angle
      error += (Math.hypot(dx, dy) - 1) ** 2
    }
    if (Math.abs(turn) > 5.08 && Math.abs(turn) < 7.6 && Math.sqrt(error / samples.length) < 0.155) {
      const center = [x + w / 2, y + h / 2]
      const radius = (w + h) / 4
      return { ...circle(center, radius), handle: { center, radius } }
    }
  }
  return radical(a[0] > b[0] ? samples.reverse() : samples, y, h, m, scale) || line()
}

function circle([cx, cy], r) {
  const k = 0.55228475 * r, t = 2 * r
  return {
    x: cx - r, y: cy - r, w: t, h: t,
    d: 'M' + [r, 0] + 'C' + [r + k, 0, t, r - k, t, r] +
      'C' + [t, r + k, r + k, t, r, t] + 'C' + [r - k, t, 0, r + k, 0, r] +
      'C' + [0, r - k, r - k, 0, r, 0] + 'Z',
  }
}

// Keep the recognized primitive and its anchor for the entire gesture.
// Handles are transient and never enter the saved page.
export function adjustShape(fit, origin, tip, scale) {
  const { handle, ...original } = fit
  if (dist(origin, tip) * scale < 3) return original
  const dx = tip[0] - origin[0], dy = tip[1] - origin[1]
  const min = 5 / scale
  if (handle.center) {
    const { center, radius } = handle
    const r = radius + dist(tip, center) - dist(origin, center)
    return circle(center, Math.max(min, Math.min(...center, r)))
  }
  if (handle.radical) {
    const [a, low, top, end] = handle.radical
    return path([a, low, top, [Math.max(top[0] + min, end[0] + dx), top[1]]])
  }
  if (handle.corners) {
    const corners = handle.corners
    const i = corners.reduce((best, c, j) => dist(origin, c) < dist(origin, corners[best]) ? j : best, 0)
    const [u, v] = corners[(i + 2) % 4]
    const x = Math.max(0, corners[i][0] + dx), y = Math.max(0, corners[i][1] + dy)
    const box = path([[x, y], [u, y], [u, v], [x, v]])
    box.d += 'Z'
    return box
  }
  const { start, end } = handle
  const target = [Math.max(0, end[0] + dx), Math.max(0, end[1] + dy)]
  const tolerance = Math.max(2 / scale, dist(start, target) * 0.035)
  if (Math.abs(target[1] - start[1]) < tolerance) target[1] = start[1]
  else if (Math.abs(target[0] - start[0]) < tolerance) target[0] = start[0]
  return path([start, target])
}

function radical(samples, y, h, m, scale) {
  const start = samples[0],
    end = samples.at(-1)
  const valley = samples.findIndex((p) => Math.abs(p[1] - y - h) < 1e-6)
  if (valley < 1 || start[1] > y + 0.89 * h || end[1] > y + 0.23 * h) return
  const low = samples[valley]
  // The actual bend is furthest from the chord between the valley and the pen lift.
  let bend = valley,
    far = 0
  for (let i = valley + 1; i < samples.length - 1; i++) {
    const d = gap(samples[i], low, end)
    if (d > far) {
      far = d
      bend = i
    }
  }
  const knee = samples[bend]
  if (
    low[0] <= start[0] ||
    knee[0] <= low[0] ||
    knee[1] > y + 0.2 * h ||
    (end[0] - knee[0]) * scale < 6
  )
    return
  const top = [knee[0], end[1]]
  if (
    samples.slice(0, valley).every((p) => gap(p, start, low) < 0.21 * m) &&
    samples.slice(valley, bend).every((p) => gap(p, low, knee) < 0.16 * m) &&
    samples.slice(bend).every((p) => gap(p, top, end) < 0.19 * m)
  )
    return { ...path([start, low, top, end]), handle: { radical: [start, low, top, end] } }
}

// Cut in document coordinates. Only touched paths are replaced, in their original stacking order.
export function cutInk(items, nodes, width) {
  const cache = new Map(),
    cuts = new Map()
  let last
  return {
    cuts,
    move(x, y) {
      const end = [x, y],
        start = last || end
      last = end
      for (const o of items) {
        if (!['pen', 'mark', 'line'].includes(o.type) || !o.d) continue
        const radius = (width + o.size) / 2
        if (
          Math.max(x, start[0]) + radius < o.x ||
          Math.min(x, start[0]) - radius > o.x + o.w ||
          Math.max(y, start[1]) + radius < o.y ||
          Math.min(y, start[1]) - radius > o.y + o.h
        )
          continue
        const node = nodes.get(o)
        if (!cache.has(o)) {
          const length = node.getTotalLength(),
            n = Math.max(1, Math.min(50000, Math.ceil(length / 1.4)))
          const pts = Array.from({ length: n + 1 }, (_, i) => {
            const p = node.getPointAtLength((length * i) / n)
            return [p.x + o.x, p.y + o.y]
          })
          cache.set(o, [pts])
        }
        let changed = false
        const parts = []
        for (const pts of cache.get(o)) {
          const runs = []
          let run = null
          for (const p of pts) {
            if (gap(p, start, end) <= radius) {
              run = null
              changed = true
              continue
            }
            if (!run) {
              run = []
              runs.push(run)
            }
            run.push(p)
          }
          if (
            runs.length > 1 &&
            dist(pts[0], pts.at(-1)) < 0.1 &&
            runs[0][0] === pts[0] &&
            runs.at(-1).at(-1) === pts.at(-1)
          ) {
            const tail = runs.pop()
            runs[0] = tail.concat(runs[0].slice(1))
          }
          for (const r of runs) if (r.length > 1) parts.push(r)
        }
        if (!changed) continue
        cache.set(o, parts)
        node.setAttribute('d', parts.map((p) => stroke(p, o.x, o.y, 'raw')).join(''))
        cuts.set(
          o,
          parts.map((p, i) => ({
            ...o, ...path(p),
            // Extra pieces belong to the same erase, not new Pencil strokes.
            ...(i ? { id: crypto.randomUUID(), fragmentOf: o.id } : {}),
          }))
        )
      }
    },
  }
}

// Sample only paths inside the sweep's bounds, once per stroke and gesture.
// The radius is measured in screen points so zooming in still allows precision.
export function strokeEraser(items, nodes, scale, erased) {
  const cache = new Map()
  let prev
  return (x, y) => {
    const end = [x, y], start = prev || end
    prev = end
    for (const o of items) {
      if (!o.d || erased.has(o)) continue
      const r = 4 / scale + o.size / 2
      if (Math.max(x, start[0]) + r < o.x || Math.min(x, start[0]) - r > o.x + o.w ||
          Math.max(y, start[1]) + r < o.y || Math.min(y, start[1]) - r > o.y + o.h) continue
      const node = nodes.get(o)
      if (!cache.has(o)) {
        const length = node.getTotalLength()
        const n = Math.min(50000, Math.max(1, Math.ceil(length * scale / 2)))
        cache.set(o, Array.from({ length: n + 1 }, (_, i) => {
          const p = node.getPointAtLength(length * i / n)
          return [p.x + o.x, p.y + o.y]
        }))
      }
      if (cache.get(o).some(p => gap(p, start, end) <= r)) {
        erased.add(o)
        node.style.display = 'none'
      }
    }
  }
}

// Require most of a stroke inside the loop. A small loop on top of a large
// pasted exercise should select the writing, leaving the exercise in place.
export function encircled(points, items, nodes) {
  const loop = new Path2D()
  const ctx = document.createElement('canvas').getContext('2d')
  let left = Infinity, top = Infinity, right = 0, bottom = 0
  for (const [x, y] of points) {
    loop.lineTo(x, y)
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  loop.closePath()
  const inside = (x, y) => ctx.isPointInPath(loop, x, y, 'evenodd')
  return items.filter(o => {
    if (o.x > right || o.y > bottom || o.x + o.w < left || o.y + o.h < top) return false
    if (o.type === 'img' && left >= o.x && top >= o.y && right <= o.x + o.w && bottom <= o.y + o.h) return false
    if (!o.d) {
      let hits = 0
      for (const i of [0.15, 0.5, 0.85]) for (const j of [0.15, 0.5, 0.85])
        if (inside(o.x + i * o.w, o.y + j * o.h)) hits++
      return hits >= 5
    }
    const node = nodes.get(o), length = node.getTotalLength()
    const n = Math.max(2, Math.min(64, Math.ceil(length / 4)))
    let hits = 0
    for (let i = 0; i <= n; i++) {
      const p = node.getPointAtLength(length * i / n)
      if (inside(o.x + p.x, o.y + p.y)) hits++
    }
    return hits > n / 2
  })
}
