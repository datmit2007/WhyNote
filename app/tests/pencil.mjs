// Run with node --test app/tests/pencil.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stroke } from '../ui/ink.js'

function knots(d) {
  assert.doesNotMatch(d, /NaN|Infinity/)
  return d.slice(1).split('C').map((s) => s.split(' ').slice(-2).map(Number))
}

// Sample each cubic rather than counting its endpoints. A single long
// cubic can now represent the entire middle of a shallow arc.
function curveSamples(d) {
  const [first, ...spans] = d.slice(1).split('C')
  let a = first.split(' ').map(Number)
  const result = [a]
  for (const span of spans) {
    const b = span.split(' ').map(Number)
    for (let j = 1; j <= 32; j++) {
      const t = j / 32, s = 1 - t
      result.push(a.map((v, k) =>
        s ** 3 * v + 3 * s * s * t * b[k] + 3 * s * t * t * b[k + 2] + t ** 3 * b[k + 4]))
    }
    a = b.slice(-2)
  }
  return result
}

const zoom = 0.804
const noisy = Array.from({ length: 190 }, (_, i) => [
  i * 0.85,
  50 + 0.9 * Math.sin(i * 0.83) + 0.65 * Math.sin(i * 1.7) + (i % 37 === 15 ? 2.7 : 0),
])

test('Steady suppresses isolated spikes more than Natural without moving the nib', () => {
  const deviations = ['balanced', 'strong'].map((mode) => {
    const points = knots(stroke(noisy, 0, 0, mode, zoom))
    assert.deepEqual(points[0], noisy[0])
    assert.deepEqual(points.at(-1), noisy.at(-1).map((v) => Math.round(v * 100) / 100))
    return Math.max(...points.slice(3, -3).map(([, y]) => Math.abs(y - 50)))
  })
  assert.ok(deviations[1] < deviations[0] && deviations[0] < 1)
})

test('round letters keep small loops and deliberate corners stay close to the tip', () => {
  const loop = Array.from({ length: 71 }, (_, i) => {
    const t = 2 * Math.PI * i / 70, r = 8 + 0.7 * Math.sin(11 * t)
    return [r * Math.cos(t), r * Math.sin(t)]
  })
  const corner = Array.from({ length: 121 }, (_, i) => [Math.min(60, i), Math.max(0, i - 60)])
  for (const mode of ['balanced', 'strong']) {
    const points = knots(stroke(loop, 0, 0, mode, zoom))
    assert.ok(points.length > 10 && points.every(([x, y]) => Math.abs(Math.hypot(x, y) - 8) < 1.2))
    const turn = knots(stroke(corner, 0, 0, mode, zoom))
    assert.ok(turn.some(([x, y]) => Math.hypot(x - 60, y) < 2))
  }
})

test('zoom affects only new smoothed Pencil ink and keeps saved coordinates portable', () => {
  assert.equal(stroke(noisy, 0, 0, 'raw', zoom), stroke(noisy, 0, 0, 'raw'))
  for (const scale of [0.4, zoom, 1, 2.5]) {
    const translated = noisy.map(([x, y]) => [x + 70, y + 8200])
    const saved = stroke(translated, 70, 8200, 'strong', scale)
    assert.equal(saved, stroke(noisy, 0, 0, 'strong', scale))
    assert.equal(stroke([[3, 7]], 0, 0, 'strong', scale), 'M3 7l.1 .1')
    assert.equal(stroke([[3, 7], [8, 4]], 0, 0, 'strong', scale), 'M3 7L8 4')
  }
})

test('short hooks and consecutive turns keep their tips without breaking the stroke', () => {
  for (const mode of ['balanced', 'strong']) {
    for (const path of [
      [[1, 1], [1, 23], [6, 21]],
      [[5, 0], [4, 22], [7, 7]],
      [[2, 4], [12, 0], [6, 27]],
      [[0, 3], [4, 0], [2, 6], [11, 1]],
    ]) {
      const d = stroke(path, 0, 0, mode, 0.877)
      assert.equal(d.split('M').length, 2)
      const output = knots(d)
      for (const [x, y] of path) assert.ok(output.some(([u, v]) => Math.hypot(x - u, y - v) < 0.2))
    }
    const dense = Array.from({ length: 61 }, (_, i) => [Math.max(0, i - 50) / 2, Math.min(i, 50) / 2])
    const output = knots(stroke(dense, 0, 0, mode, 0.877))
    assert.ok(output.some(([x, y]) => Math.hypot(x, y - 25) < 0.2))
  }
})

test('an isolated bump does not become a sharp corner on a smooth arc', () => {
  const arc = Array.from({ length: 81 }, (_, i) => {
    const t = (i - 40) / 100
    return [50 * (1 - Math.cos(t)) + (i === 40 ? 1.4 : 0), 50 * Math.sin(t)]
  })
  for (const mode of ['balanced', 'strong']) {
    const output = knots(stroke(arc, 0, 0, mode, 0.877))
    // A lone outlier should have the same result as interpolating past it.
    const clean = arc.filter((_, i) => i !== 40)
    assert.deepEqual(output, knots(stroke(clean, 0, 0, mode, 0.877)))
    const middle = curveSamples(stroke(arc, 0, 0, mode, 0.877)).filter(([, y]) => Math.abs(y) < 6)
    assert.ok(middle.length > 5)
    for (const [x, y] of middle) assert.ok(Math.abs(Math.hypot(x - 50, y) - 50) < 0.3)
  }
})


test('a long nearly vertical sweep has few joins and follows gentle drift', () => {
  const zoom = 0.839
  const samples = Array.from({ length: 501 }, (_, i) => [
    (12 + 0.051 * i + 1.4 * Math.sin(i / 38) + 0.17 * Math.sin(i * 1.73) + 0.14 * Math.cos(i * 0.46)) / zoom,
    0.84 * i / zoom,
  ])
  for (const mode of ['balanced', 'strong']) {
    const d = stroke(samples, 0, 0, mode, zoom)
    assert.ok(knots(d).length < 50)
    for (const [x, y] of curveSamples(d)) {
      const i = y * zoom / 0.84
      if (i > 20 && i < 480)
        assert.ok(Math.abs(x * zoom - (12 + i * 0.051 + 1.4 * Math.sin(i / 38))) < 0.13)
    }
  }
})

test('diagonal of a three stays smooth before the middle reversal at 250%', () => {
  const diagonal = Array.from({ length: 33 }, (_, i) => [
    (38 - 1.1 * i + 0.65 * Math.sin(i * 1.3)) / 2.5, i / 2.5,
  ])
  const bend = diagonal.at(-1)
  // Simulate a fast diagonal followed by a slowdown into the bend.
  const fast = diagonal.filter((_, i) => i % 3 === 0 || i === 32)
  const glyph = [...fast, [5, 13], [10, 15], [13, 17], [12, 19], [1, 32]]
  for (const mode of ['balanced', 'strong']) {
    const curve = curveSamples(stroke(glyph, 0, 0, mode, 2.5))
    assert.ok(curve.some(([x, y]) => Math.hypot(x - bend[0], y - bend[1]) < 0.2))
    const errors = curve.filter(([, y]) => y > 3 && y < 9)
      .map(([x, y]) => Math.abs((x + 1.1 * y) * 2.5 - 38))
    assert.ok(errors.length > 0)
    assert.ok(Math.max(...errors) < 0.08, String(Math.max(...errors)))
  }
})

test('a tiny deliberate double reversal in a three keeps both tips', () => {
  const turns = [[10, 0], [0, 7], [2, 7.2], [0, 8.5], [10, 12]]
  const raw = [turns[0]]
  for (let i = 1; i < turns.length; i++) {
    const [x, y] = turns[i - 1], dx = turns[i][0] - x, dy = turns[i][1] - y
    const n = Math.ceil(Math.hypot(dx, dy) / 0.25)
    for (let j = 1; j <= n; j++) raw.push([x + dx * j / n, y + dy * j / n])
  }
  const curve = curveSamples(stroke(raw, 0, 0, 'strong', 1))
  for (const [x, y] of turns.slice(1, 4)) {
    const error = Math.min(...curve.map(([u, v]) => Math.hypot(u - x, v - y)))
    assert.ok(error < 0.25, String(error))
  }
})

test('incremental Pencil preview matches the full filter, including changing pointer tails', () => {
  for (const zoom of [.55, 1, 2.5]) {
    const cache = {}, points = []
    for (let i=0; i<1200; i++) {
      points.push([i*.35 + Math.sin(i/10)*5, Math.cos(i/14)*12 + Math.sin(i/33)])
      if (i%47) continue
      const raw = points.concat([[i*.35, i%4]])
      assert.equal(stroke(raw,0,0,'strong',zoom,cache), stroke(raw,0,0,'strong',zoom))
    }
  }
})
