const assert = require('node:assert/strict')
module.exports = async ({ p, click, wait, shot, flush, go, enter }) => {
  await p.keyboard.press('Control+Enter')
  await enter('Geometry')
  await click('#zoom')
  await click('#popup button:has-text("100%")')
  await p.keyboard.press('p')
  const box = await p.locator('#canvas').boundingBox()
  const draw = async (pts, hold = true, adjust) => {
    const move = ([x, y]) => p.mouse.move(box.x + x, box.y + y)
    await move(pts[0])
    await p.mouse.down()
    for (const pt of pts.slice(1)) await move(pt)
    if (hold) await wait(540)
    if (adjust) await move(adjust)
    await p.mouse.up()
  }
  const items = () => p.evaluate(async () => (await import('./store.js')).doc.items)
  await draw([
    [90, 100],
    [170, 103],
    [225, 99],
    [300, 101],
  ])
  assert.equal((await items())[0].h, 0)
  await draw([
    [90, 180],
    [280, 181],
    [279, 300],
    [91, 298],
    [91, 182],
  ])
  await draw(
    Array.from({ length: 33 }, (_, i) => [
      430 + (69 + 5 * Math.sin(i)) * Math.cos((Math.PI * i) / 18),
      240 + 51 * Math.sin((Math.PI * i) / 18),
    ])
  )
  await draw([
    [580, 240],
    [602, 275],
    [626, 181],
    [735, 182],
  ])
  const paths = (await items()).map((o) => o.d)
  assert.match(paths[1], /L.*Z$/)
  assert.match(paths[2], /C.*Z$/)
  assert.equal(paths[3], 'M0 58L22 93L46 0L155 0')
  await draw([[420, 84], [500, 86], [570, 84]], true, [610, 128])
  const adjusted = (await items()).at(-1)
  assert.equal(adjusted.d, 'M0 0L190 44')
  assert.ok(!('handle' in adjusted))
  await p.keyboard.press('Control+z')
  await p.keyboard.press('v')
  await draw([[125,100]],false)
  await shot('SelectionActions','.selectionBar')
  await click('.selectionBar button:has-text("Center")')
  assert.ok(Math.abs((await items())[0].x + 105 - 598.7) < 0.01)
  await click('.selectionBar button:has-text("Delete")')
  assert.equal((await items()).length,3)
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')
  await p.keyboard.press('q')
  await draw([[75, 70], [310, 75], [312, 140], [80, 130], [75, 70]], false)
  const loop = () => draw([[75, 70], [310, 75], [312, 140], [80, 130], [75, 70]], false)
  await shot('Lasso', '#workspace')
  await click('.selectionBar button:has-text("Center")')
  const centered = (await items())[0]
  assert.ok(Math.abs(centered.x + centered.w / 2 - 598.7) < 0.01)
  assert.equal(centered.y, 100)
  assert.equal((await items())[1].x, 90)
  assert.ok(await p.locator('.selectionBar button').first().isDisabled())
  await click('.selectionBar button:has-text("Delete")')
  assert.equal((await items()).length, 3)
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')
  await loop()
  await draw([[150, 100], [164, 115]], false)
  assert.equal((await items())[0].x, 104)
  assert.equal((await items())[1].x, 90)
  await p.keyboard.press('Control+z')
  await p.keyboard.press('p')
  await draw([[350, 108]], false)
  await draw([[368, 108]], false)
  await p.keyboard.press('e')
  await draw([[353, 108]], false)
  assert.equal((await items()).length, 5)
  assert.equal((await items()).at(-1).x, 368)
  await draw([[368, 108]], false)
  assert.equal((await items()).length, 4)
  const checks = await p.evaluate(async () => {
    const { recognize } = await import('./geometry.js')
    const loop = (arc, r) =>
      Array.from({ length: 49 }, (_, i) => [
        100 + r * Math.cos((i * arc) / 48),
        100 + r * Math.sin((i * arc) / 48),
      ])
    return [
      loop(-5.55, 10),
      loop(6.95, 38),
      loop(4.3, 50),
      [
        [10, 20],
        [21, 45],
        [31, 5],
        [43, 5],
      ],
      [
        [900, 5],
        [31, 5],
        [21, 45],
        [10, 20],
      ],
    ].map((pts) => recognize(pts, 1)?.d || '')
  })
  assert.match(checks[0], /C.*Z$/)
  assert.match(checks[1], /C.*Z$/)
  assert.equal(checks[2], '')
  assert.deepEqual(checks.slice(3), ['M0 15L11 40L21 0L33 0', 'M0 15L11 40L21 0L890 0'])
  await p.locator('#erase').hover()
  await wait(300)
  assert.equal(await p.locator('#popup').getByText('Small').count(), 0)
  await click('#popup button:has-text("Partial")')
  assert.equal(await p.locator('#popup').getByText('Small').count(), 1)
  await shot('Eraser', '#popup')
  await p.keyboard.press('Escape')
  await draw(
    [
      [180, 75],
      [180, 130],
    ],
    false
  )
  const cut = await items()

  assert.equal(cut.length, 5)
  assert.ok(cut.every((o) => o.id))
  assert.equal(new Set(cut.map((o) => o.id)).size, cut.length)
  assert.ok(cut[0].x + cut[0].w < 175 && cut[1].x > 185)
  await p.keyboard.press('Control+z')
  assert.equal((await items()).length, 4)
  await p.keyboard.press('Control+y')
  assert.deepEqual(await items(), cut)
  await flush()
  await go()
  assert.deepEqual(await items(), cut)
  await shot('Geometry')
  await p.keyboard.press('e')
  await draw(
    [
      [430, 130],
      [430, 350],
    ],
    false
  )
  assert.equal((await items()).filter((o) => o.y > 160 && o.x > 350 && o.x < 510).length, 2)
  await p.keyboard.press('Control+z')
  assert.deepEqual(await items(), cut)
  await p.keyboard.press('h')
  await draw(
    [
      [100, 410],
      [170, 401],
      [300, 410],
    ],
    false
  )
  await p.keyboard.press('e')
  await draw(
    [
      [195, 360],
      [195, 450],
    ],
    false
  )
  assert.equal((await items()).filter((o) => o.type === 'mark').length, 2)
  await p.locator('#pen').hover()
  await wait(300)
  await click('#popup .segments button:text-is("Off")')
  await p.keyboard.press('Escape')
  await draw([
    [90, 480],
    [170, 483],
    [225, 479],
    [300, 481],
  ])
  assert.ok((await items()).at(-1).h > 0)
  console.log('PASS: four held shapes, partial sweep, undo/redo and .wnote round trip.')
}
