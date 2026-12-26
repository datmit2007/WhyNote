import { blank } from './store.js'

// An editable example: one pasted problem, diagram, labels and independent pen strokes.
export async function example() {
  const doc = blank(),
    pic = document.createElement('canvas')
  pic.width = 2028
  pic.height = 224
  const c = pic.getContext('2d')
  c.scale(2, 2)
  c.fillStyle = '#fffefc'
  c.fillRect(0, 0, 1014, 112)
  c.fillStyle = '#19191a'
  c.font = 'bold 25px Georgia'
  c.fillText('Exercise 4.4', 26, 42)
  c.font = '23px "Times New Roman"'
  c.fillText('Find the area bounded by the parabola', 26, 82)
  const next = 33 + c.measureText('Find the area bounded by the parabola').width
  c.font = 'italic 24px "Times New Roman"'
  c.fillText('y = 4x − x²', next, 82)
  c.font = '23px "Times New Roman"'
  c.fillText('and the x-axis.', next + 119, 82)
  const file = crypto.randomUUID() + '.png'
  const assets = { [file]: pic.toDataURL().split(',')[1] }
  doc.items.push({ type: 'img', file, x: 41, y: 40, w: 1014, h: 112 })
  const ink = '#f2ede5',
    blue = '#82c6ef',
    rose = '#ff83ac',
    sand = '#f7ce85'
  function pen(x, y, w, h, d, color = ink, size = 3, type = 'pen') {
    doc.items.push({ x, y, w, h, d, color, size, type })
  }
  function line(x, y, u, v, color = ink, size = 2.5) {
    const a = Math.min(u, x),
      b = Math.min(v, y)
    pen(
      a,
      b,
      Math.abs(x - u),
      Math.abs(y - v),
      'M' + (x - a) + ' ' + (y - b) + 'L' + (u - a) + ' ' + (v - b),
      color,
      size,
      'line'
    )
  }
  function label(x, y, text, w, color = ink, size = 24) {
    doc.items.push({ type: 'text', x, y, text, w, h: size * 1.4, color, size })
  }
  // f(x) = 4x - x²
  for (let k = 1; k < 28; k++) {
    const x = 159 + k * 14,
      u = k / 7 - 2,
      n = Math.round(43 * (4 - u * u))
    pen(x - 3, 440 - n, 7, n, 'M6 0L0 ' + n, '#407399', 10, 'mark')
  }
  line(83, 442, 631, 442)
  line(159, 501, 159, 193)
  pen(149, 192, 21, 20, 'M0 20L10 0L21 20')
  pen(613, 431, 19, 20, 'M0 0L19 11L0 20')
  pen(138, 266, 434, 217, 'M0 216Q217 -216 434 216', blue, 3.8)
  for (let i = 0; i < 12; i++) line(160 + i * 16, 266, 166 + i * 16, 266, '#b6ada4', 1.6)
  for (let i = 0; i < 11; i++) line(355, 269 + i * 16, 355, 275 + i * 16, '#b6ada4', 1.6)
  label(111, 172, 'y', 23)
  label(644, 422, 'x', 23)
  label(119, 442, 'O', 23)
  label(346, 451, '2', 23)
  label(529, 451, '4', 22)
  label(126, 247, '4', 22)
  label(603, 202, 'y = 4x − x²', 210, blue, 26)
  pen(476, 235, 103, 45, 'M103 0Q33 1 0 45M5 26L0 45L22 42', blue, 2.5)
  label(686, 311, 'Intercepts', 240, rose, 21)
  label(687, 358, 'x = 0   and   x = 4', 325, ink, 24)
  pen(556, 401, 137, 29, 'M137 0Q86 34 0 19M14 10L0 19L13 29', rose, 2.5)
  const glyph = {
    S: [27, 'M25 5C23 -5 3 4 5 12C6 17 24 18 22 26Q19 39 1 32'],
    '=': [23, 'M1 13L22 12M1 23L21 22'],
    4: [21, 'M15 1L1 22L21 21M16 10L16 35'],
    0: [20, 'M13 2C1 -1 -3 36 8 35C22 36 23 1 13 2'],
    2: [21, 'M2 9C8 -5 25 0 17 14L1 34L20 33'],
    3: [20, 'M2 5Q24 -4 15 10L9 16C26 14 17 42 1 33'],
    x: [19, 'M1 15L17 35M18 14L0 35'],
    d: [19, 'M14 17C2 10 -5 38 7 34Q13 32 17 12L19 0L14 34'],
    '-': [23, 'M1 22L22 21'],
    '(': [12, 'M11 0Q-6 17 7 37'],
    ')': [12, 'M5 0Q18 18 0 38'],
    '[': [11, 'M11 0H2L1 38H10'],
    ']': [11, 'M1 1L11 0L10 38H0'],
    '∫': [25, 'M22 2Q13 -4 13 15L10 47Q9 61 0 53'],
  }
  function write(x, y, str, s = 1, color = ink) {
    for (let ch of str) {
      if (ch === ' ') {
        x += 13 * s
        continue
      }
      const [w, d] = glyph[ch]
      pen(
        x,
        y,
        w * s,
        (ch === '∫' ? 56 : 38) * s,
        d.replace(/-?\d+/g, (n) => +n * s),
        color,
        3 * Math.sqrt(s)
      )
      x += (w + 5) * s
    }
    return x
  }
  write(93, 548, 'S =')
  write(185, 538, '∫')
  write(211, 527, '4', 0.6)
  write(205, 583, '0', 0.6)
  let x = write(245, 548, '(4x - x')
  write(x, 548, '2', 0.57)
  x = write(x + 18, 548, ') dx = ')
  x = write(x, 548, '[2x')
  write(x, 548, '2', 0.57)
  x = write(x + 14, 548, ' - ')
  write(x, 528, 'x')
  write(x + 22, 530, '3', 0.55)
  line(x - 6, 568, x + 41, 568)
  write(x + 5, 575, '3', 0.84)
  write(x + 54, 548, ']')
  write(x + 72, 533, '4', 0.62)
  write(x + 72, 578, '0', 0.62)
  write(147, 666, '=')
  write(213, 643, '32', 1, sand)
  line(207, 686, 268, 686, sand)
  write(229, 692, '3', 1, sand)
  pen(190, 627, 100, 115, 'M2 3Q51 -1 99 2L96 111Q43 116 0 112Z', rose, 2.4)
  return { doc, assets }
}
