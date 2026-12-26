// Geometric filtering keeps the response independent of input device event rate.
// Work in document coordinates. The live path, saved path and PDF use the same curves.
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
export function stroke(raw, x, y, mode) {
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
