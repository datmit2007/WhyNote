// Geometric filtering keeps the response independent of input device event rate.
// Work in document coordinates. The live path, saved path and PDF use the same curves.
export const steady = 'strong'
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const round = (x) => Math.round(x * 100) / 100
function resample(raw, step) {
  const out = [raw[0]]
  let remaining = step
  for (let i = 1; i < raw.length; i++) {
    const a = raw[i - 1],
      b = raw[i],
      len = distance(a, b)
    if (!len) continue
    while (remaining <= len) {
      const t = remaining / len
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      remaining += step
    }
    remaining -= len
  }
  if (out.length > 1 && distance(out.at(-1), raw.at(-1)) < step * 0.38) out.pop()
  out.push(raw.at(-1))
  return out
}
function cosine(a, b, c) {
  const denom = distance(a, b) * distance(b, c)
  return denom ? ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / denom : 1
}
function smooth(raw, strong) {
  const points = resample(raw, 1.75),
    n = points.length - 1
  if (n < 4) return points
  // Pin deliberate turns (e.g. the corner of a 4). Do not average across them.
  const radius = strong ? 9 : 6,
    span = Math.min(5, Math.floor(n / 3)),
    turns = []
  for (let i = span; i <= n - span; i++) {
    const dot = cosine(points[i - span], points[i], points[i + span])
    if (dot > 0.34) continue
    const last = turns.at(-1)
    if (last && i - last.i <= span) {
      if (dot < last.dot) turns[turns.length - 1] = { i, dot }
    } else turns.push({ i, dot })
  }
  const out = [points[0]]
  let start = 0
  for (const { i: end } of [...turns, { i: n }]) {
    for (let i = start + 2; i < end - 1; i += 2) {
      const r = Math.min(radius, i - start, end - i)
      let x = 0,
        y = 0,
        sum = 0
      for (let j = -r; j <= r; j++) {
        const w = (1 - (j / (r + 1)) ** 2) ** 2
        x += points[i + j][0] * w
        y += points[i + j][1] * w
        sum += w
      }
      out.push([x / sum, y / sum])
    }
    out.push(points[end])
    start = end
  }
  return out
}
// A continuous, local filter for the Pencil. Average by distance travelled
// on screen, not by sample count. A slow stroke can have many points per
// pixel. Keep all original samples in the bend, including the tip of a hook.
function pencilStroke(raw, strong, zoom, pair, cache) {
  const unit = 1 / Math.min(2.5, Math.max(0.4, zoom))
  const points = []
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i]
    if (i >= 2 && i + 2 < raw.length) {
      const a = raw[i - 1], b = raw[i + 1]
      // Drop a single lateral spike only on a continuous, straight run.
      if (cosine(a, p, b) <= 0 && distance(a, b) < 3 * unit &&
          cosine(raw[i - 2], a, b) >= 0.85 && cosine(a, b, raw[i + 2]) >= 0.85) continue
    }
    if (!points.length || distance(p, points.at(-1)) > 0.001) points.push(p)
  }
  const n = points.length - 1
  if (n < 1) return 'M' + pair(points[0]) + 'l.1 .1'
  const arc = new Float64Array(n + 1)
  for (let i = 1; i <= n; i++) arc[i] = arc[i - 1] + distance(points[i - 1], points[i]) / unit
  // Integrate over a compact window with nonuniform sample spacing.
  function average(i, radius) {
    const p = points[i]
    let dx = 0, dy = 0, sum = 0
    let l = i, r = i
    while (l > 0 && arc[i] - arc[l] < radius) l--
    while (r < n && arc[r] - arc[i] < radius) r++
    for (let j = l; j <= r; j++) {
      const t = (arc[j] - arc[i]) / radius
      if (Math.abs(t) >= 1) continue
      const weight = (1 - t * t) ** 2 * Math.min(2, arc[Math.min(n, j + 1)] - arc[Math.max(0, j - 1)])
      dx += weight * (points[j][0] - p[0])
      dy += weight * (points[j][1] - p[1])
      sum += weight
    }
    return [p[0] + dx / sum, p[1] + dy / sum]
  }
  // During one drag only the end of the path changes. Reuse samples
  // whose full filter window (including the guide) is in the common prefix.
  let stable = 0
  if (cache?.points) {
    while (stable <= n && cache.points[stable] === points[stable]) stable++
    stable = Math.max(0, stable - 2)
    const limit = arc[stable] - 32
    while (stable && arc[stable] >= limit) stable--
  }
  const guide = points.map((p, i) => i < stable ? cache.guide[i] : !i || i === n ? p : average(i, 3.5))
  const smoothPoints = points.map((p, i) => {
    if (i < stable) return cache.smoothPoints[i]
    if (!i || i === n) return p
    // Detect a reversal on the scale of a small hook before the wider
    // smoothing window can average both arms of the turn together.
    let left = i - 1, right = i + 1
    while (left > 0 && arc[i] - arc[left] < 1.6) left--
    while (right < n && arc[right] - arc[i] < 1.6) right++
    if (left <= i - 3 && right >= i + 3 &&
        cosine(points[left], p, points[right]) < -0.35 &&
        cosine(points[left], points[i - 1], p) > 0.72 &&
        cosine(p, points[i + 1], points[right]) > 0.72) return p
    let l = i - 1, r = i + 1
    while (l > 0 && arc[i] - arc[l] < 6) l--
    while (r < n && arc[r] - arc[i] < 6) r++
    const straight = Math.max(0, Math.min(1, (cosine(guide[l], guide[i], guide[r]) - 0.15) / 0.8))
    const span = Math.min(arc[i], arc[n] - arc[i])
    const direct = distance(points[l], p) + distance(points[r], p)
    const coherence = Math.min(1, direct / ((arc[r] - arc[l]) * unit))
    const protect = Math.min(arc[i] - arc[i-1], arc[i+1] - arc[i]) > 3 ? 1 :
      Math.max(0, Math.min(1, (coherence - 0.66) / 0.31))
    const reach = Math.max(straight, 1 - protect)
    const radius = Math.min(span, (strong ? 6 : 5) + (strong ? 11 : 8) * reach)
    // Long, gently drifting lines need a wider window than lettering.
    // Allow that only when the surrounding path also stays straight.
    const reachLong = Math.min(span, strong ? 26 : 18)
    while (l > 0 && arc[i] - arc[l] < reachLong) l--
    while (r < n && arc[r] - arc[i] < reachLong) r++
    const alignment = cosine(guide[l], guide[i], guide[r])
    const blend = Math.max(0, Math.min(1, (alignment - 0.97) / 0.022)) * straight ** 4
    const broad = average(i, radius)
    const fine = average(i, 0.65 * radius)
    const u = (fine[0] - p[0]) * protect + (broad[0] - p[0]) * (1 - protect)
    const v = (fine[1] - p[1]) * protect + (broad[1] - p[1]) * (1 - protect)
    const limit = (strong ? 0.6 : 0.42) * unit
    const k = (1 - protect * (1 - straight) ** 2) * Math.min(1, limit / (Math.hypot(u,v) || 1) + (1 - protect) * 1.4)
    const x = p[0] + k * u, y = p[1] + k * v
    if (!blend) return [x, y]
    const wide = average(i, reachLong)
    const delta = distance(wide, p) / unit
    const mix = blend * Math.min(1, 0.65 / (delta || 1))
    return [x + mix * (wide[0] - x), y + mix * (wide[1] - y)]
  })
  // A pointwise displacement limit can leave a ripple along diagonals.
  // Average at equal distances on either side, independent of Pencil speed.
  // Shorten the window near a bend so it cannot reach across a hook.
  const length = new Float64Array(n + 1)
  for (let i = 1; i <= n; i++)
    length[i] = length[i - 1] + distance(smoothPoints[i - 1], smoothPoints[i])
  function sample(i, offset) {
    const target = length[i] + offset
    let j = i
    while (j > 0 && length[j] > target) j--
    while (j < n && length[j + 1] <= target) j++
    if (j === n) return smoothPoints[n]
    const a = smoothPoints[j], b = smoothPoints[j + 1]
    const t = (target - length[j]) / (length[j + 1] - length[j] || 1)
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
  }
  const radius = (strong ? 4.2 : 3.1) * Math.max(unit, 1.25)
  const boundary = length[Math.max(0, stable - 1)] - radius
  const refined = smoothPoints.map((p, i) => {
    if (length[i] < boundary) return cache.refined[i]
    const span = Math.min(length[i], length[n] - length[i], radius)
    if (!span) return p
    const turn = cosine(sample(i, -span), p, sample(i, span))
    if (turn <= 0) return p
    const step = span * turn ** 2 / (strong ? 3 : 3.8)
    let x = 0, y = 0
    for (let k = 1; k <= 3; k++) {
      const a = sample(i, -step * k), b = sample(i, step * k)
      const weight = (k === 1 ? 15 : k === 2 ? 6 : 1) / 64
      x += (a[0] + b[0] - 2 * p[0]) * weight
      y += (a[1] + b[1] - 2 * p[1]) * weight
    }
    return [p[0] + x, p[1] + y]
  })
  if (cache) Object.assign(cache, { points, guide, smoothPoints, refined })
  return pencilPath(refined, pair, unit, cache)
}

// Use one smooth cubic over a long shallow span when it fits the sampled
// path. Subdivide around fine details. This avoids hundreds of short SVG
// stroke joins on nearly vertical lines at fractional display scales.
function pencilPath(points, pair, unit, cache) {
  const n = points.length - 1
  const tangent = points.map((p, i) => {
    const a = points[i - 1] || p, b = points[i + 1] || p
    const k = Math.max(0, cosine(a, p, b)) / (distance(a, b) || 1)
    return [(b[0] - a[0]) * k, (b[1] - a[1]) * k]
  })
  let d = 'M' + pair(points[0])
  function segment(i, j) {
    const a = points[i], b = points[j]
    const len = distance(a, b)
    const u = [a[0] + len * tangent[i][0] / 3, a[1] + len * tangent[i][1] / 3]
    const v = [b[0] - len * tangent[j][0] / 3, b[1] - len * tangent[j][1] / 3]
    if (j > i + 1) {
      let split = 0, error = 0.045 * unit
      const dx = b[0] - a[0], dy = b[1] - a[1]
      let last = 0
      for (let k = i + 1; k < j; k++) {
        const p = points[k]
        const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len || 1)
        if (t <= last || t >= 1) {
          split = (i + j) >> 1
          break
        }
        last = t
        const s = 1 - t
        const x = a[0]*s**3 + 3*u[0]*s*s*t + 3*v[0]*s*t*t + b[0]*t**3
        const y = a[1]*s**3 + 3*u[1]*s*s*t + 3*v[1]*s*t*t + b[1]*t**3
        const delta = Math.hypot(p[0] - x, p[1] - y)
        if (delta > error) { split = k; error = delta }
      }
      if (split) {
        segment(i, split)
        segment(split, j)
        return
      }
    }
    d += 'C' + pair(u) + ' ' + pair(v) + ' ' + pair(b)
  }
  const chunks = []
  for (let i = 0; i < n; i += 96) {
    const old = cache?.chunks?.[chunks.length]
    // The end tangent uses the following point too.
    if (old && old.end === points[i + 97]) {
      d += old.path
      chunks.push(old)
      continue
    }
    const start = d.length
    segment(i, Math.min(n, i + 96))
    if (cache && i + 97 <= n) chunks.push({ end: points[i + 97], path: d.slice(start) })
  }
  if (cache) cache.chunks = chunks
  return d
}

export function stroke(raw, x, y, mode, pencilZoom = 0, cache) {
  const pair = ([u, v]) => round(u - x) + ' ' + round(v - y)
  let d = 'M' + pair(raw[0])
  if (raw.length === 1) return d + 'l.1 .1'
  if (raw.length === 2) return d + 'L' + pair(raw[1])
  if (mode === 'raw')
    return (
      d +
      raw
        .slice(1)
        .map((p) => 'L' + pair(p))
        .join('')
    )
  if (pencilZoom) return pencilStroke(raw, mode === 'strong', pencilZoom, pair, cache)
  const points = smooth(raw, mode === 'strong')
  // Limit tangents by the adjacent segment lengths to avoid overshoot at corners.
  const tangents = points.map((p, i) => {
    const a = points[i - 1] || p,
      b = points[i + 1] || p
    const angle = Math.max(0, Math.min(1, (cosine(a, p, b) + 0.2) / 0.9))
    const k = angle / (distance(a, p) + distance(p, b) || 1) / 3
    return [(b[0] - a[0]) * k, (b[1] - a[1]) * k]
  })
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      len = distance(a, b),
      u = tangents[i - 1],
      v = tangents[i]
    d +=
      'C' +
      pair([a[0] + len * u[0], a[1] + len * u[1]]) +
      ' ' +
      pair([b[0] - len * v[0], b[1] - len * v[1]]) +
      ' ' +
      pair(b)
  }
  return d
}
