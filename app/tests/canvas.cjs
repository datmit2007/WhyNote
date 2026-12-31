const assert = require('node:assert/strict')

module.exports = async ({ p, click, wait, shot, flush, go }) => {
  await p.setViewportSize({ width: 1920, height: 1040 })
  await click('#reopen')
  await click('.row.page:has-text("Scratchpad")')
  await wait(200)
  await p.keyboard.press('p')
  await click('#settings')
  for (const theme of ['Lavender', 'Crimson', 'Typewriter']) {
    await click('#dialogBody button:has-text("' + theme + '")')
    assert.equal(
      await p.evaluate(
        () =>
          getComputedStyle(document.body).getPropertyValue('--bg').trim() ===
          getComputedStyle(document.getElementById('viewport')).getPropertyValue('--sheet').trim()
      ),
      true
    )
  }
  await click('#categories button:has-text("Paper")')
  const follow = '#dialogBody [aria-label="Follow theme"]'
  await click(follow)
  assert.equal(await p.locator(follow).getAttribute('aria-checked'), 'false')
  await click(follow)
  await p.keyboard.press('Escape')
  for (const zoom of ['25%', '50%', '85%', '125%', '200%', 'fit', '100%']) {
    await p.evaluate(async (z) => {
      ;(await import('./drawing.js')).layout(z)
    }, zoom)
    await wait(90)
    assert.equal(
      await p.evaluate(() => {
        const v = document.querySelector('#viewport'),
          b = v.getBoundingClientRect(),
          c = document.querySelector('#canvas')
        return (
          c.getBoundingClientRect().width >= v.clientWidth - 1 &&
          !!document.elementFromPoint(b.left + v.clientWidth - 3, b.top + 300)?.closest('#canvas')
        )
      }),
      true,
      'canvas must fill view at ' + zoom
    )
  }
  const v = p.locator('#viewport')
  for (const z of ['fit', '100%']) {
    await p.evaluate(async (s) => (await import('./drawing.js')).layout(s), z)
    await v.evaluate((e) =>
      e.dispatchEvent(new WheelEvent('wheel', { shiftKey: true, deltaY: 500, cancelable: true }))
    )
    await p.waitForFunction(() => document.querySelector('#viewport').scrollLeft === 500)
    assert.equal(await v.evaluate((e) => e.scrollLeft), 500, 'preserve horizontal pan at ' + z)
    await v.evaluate((e) => (e.scrollLeft = 0))
  }
  await p.evaluate(async () => {
    const { prefs } = await import('./store.js')
    prefs.pen = '#f4eee5'
    prefs.smoothing = 'balanced'
  })
  const box = await p.locator('#canvas').boundingBox()
  const pen = async (x, y, u, v) => {
    await p.mouse.move(x + box.x, y + box.y)
    await p.mouse.down()
    await p.mouse.move(u + box.x, v + box.y, { steps: 12 })
    await p.mouse.up()
  }
  await p.keyboard.press('p')
  await pen(80, 128, 160, 160)
  await pen(1290, 135, 1480, 155)
  assert.deepEqual(await flush(), ['Notebook/Scratchpad', ['pen', 'pen']])
  await go()
  const end = await p.evaluate(async () => {
    const { doc } = await import('./store.js'),
      o = doc.items.at(-1)
    return o.d.includes('C') ? o.x + o.w : 0
  })
  assert.ok(end >= 1479)
  await click('#pdf')
  const width = Number(await p.locator('#pdfView svg svg').first().getAttribute('width'))
  assert.ok(width > end, 'wide handwriting must fit inside PDF')
  await p.locator('#dialogBody input[type=text]').fill('Wide')
  await click('#buttons .primary')
  await p.waitForSelector('#dialog', { state: 'hidden' })
  await click('#paperOptions')
  await click('#popup button:has-text("Dots")')
  await click('#pdf')
  await p.locator('#dialogBody input[type=text]').fill('Dots')
  await click('#buttons .primary')
  await p.waitForSelector('#dialog', { state: 'hidden' })
  await click('#paperOptions')
  await click('#popup button:has-text("Ruled")')
  await flush()
  // Load the original settings without modifying a real notebook.
  await p.evaluate(async () => {
    const s = await import('./store.js')
    s.doc.paper = { gap: 59, pattern: 'lines', paper: '#201f1e', rule: '#1b4059', edge: '#95343b' }
    delete s.prefs.mode
    delete s.prefs.smoothing
    delete s.prefs.showGuide
    delete s.prefs.horizontal
    s.prefs.guide = true
    s.prefs.width = 3
    s.prefs.zoom = '75%'
    s.prefs.smoothing = 'strong'
    delete s.doc.createdAt
    s.dirty()
  })
  await flush()
  await go()
  const migrated = await p.evaluate(async () => {
    const s = await import('./store.js'),
      d = await import('./drawing.js')
    if (!Number.isFinite(Date.parse(s.doc.createdAt))) throw Error('File creation date fallback failed')
    const opts = [
      (await import('./ink.js')).steady,
      'smoothing' in s.prefs,
      s.prefs.showGuide,
      s.prefs.width,
      s.prefs.zoom,
      d.sheetStyle().paper,
    ]
    s.doc.paper.paper = '#161514'
    opts.push(d.sheetStyle().paper)
    s.doc.paper.paper = '#201f1e'
    return opts
  })
  assert.deepEqual(migrated, ['strong', false, false, 3, '100%', '#1b1b1b', '#161514'])
  // Compare the exact same noisy digit samples through the production renderer.
  const result = await p.evaluate(async () => {
    const { stroke } = await import('./ink.js')
    const { svg, art, sheetStyle } = await import('./drawing.js')
    const paper = sheetStyle()
    const study = svg('svg', { id: 'study', width: 652, height: 446, viewBox: '0 0 652 446' })
    study.style.cssText = 'position:fixed;left:0;top:0;z-index:100;background:' + paper.paper
    document.body.append(study)
    const samples = [
      'M0 41 Q13 25 23 5 Q24 3 24 9 L25 89',
      'M62 12 Q63 4 74 5 Q93 5 91 26 C95 48 71 66 57 87 L94 87',
      'M137 5 C173 8 157 32 135 42 Q134 44 141 49 C168 67 164 80 140 87',
      'M224 5 Q209 31 207 52 L257 55',
      'M240 25 L232 88',
    ].map((d, k) => {
      const curve = svg('path', { d }),
        out = []
      for (let i = 0; i < curve.getTotalLength(); i += 2.1) {
        const { x, y } = curve.getPointAtLength(i)
        out.push([
          x + 1.18 * Math.sin(i * 24.9 + k) + 0.6 * Math.cos(i * 3),
          y + 1.25 * Math.cos(i * 10.6 + k) + 0.5 * Math.sin(i * 0.4),
        ])
      }
      return out
    })
    const jitter = []
    for (const [i, [key, label]] of [
      ['raw', 'Off'],
      ['balanced', 'Natural'],
      ['strong', 'Steady'],
    ].entries()) {
      const y = i * 144
      for (const n of [y + 26, y + 85, y + 144])
        study.append(svg('path', { d: 'M0 ' + n + 'H652', stroke: paper.rule }))
      const title = svg('text', {
        x: 44,
        y: y + 79,
        fill: 'var(--fg)',
        'font-size': 20,
        'font-family': 'Quattro',
      })
      title.textContent = label
      study.append(title)
      for (const [j, raw] of samples.entries()) {
        const d = stroke(raw, 0, 0, key),
          el = art({ type: 'pen', x: 246, y: y + 26, size: 4, color: '#f4eee5', d })
        study.append(el)
        if (j === 0) {
          let sum = 0
          for (let n = 55; n < 107; n++) {
            const a = el.getPointAtLength(n - 1),
              b = el.getPointAtLength(n),
              c = el.getPointAtLength(n + 1)
            sum += Math.abs(a.x + c.x - 2 * b.x)
          }
          jitter.push(sum)
        }
      }
    }
    return jitter
  })
  await shot('InkStudy', '#study')
  assert.ok(result[1] < result[0] && result[2] < result[0])
  console.log(
    'PASS: full width 25–200%, theme matching, horizontal pan, wide ink reload and PDF. Digit jitter',
    result
  )
}
