const assert = require('node:assert/strict')

// Route only the test document's copy/paste events through an isolated DataTransfer.
// Keyboard events are scoped to this page and never invoke the real OS clipboard.
exports.clipboard = async ({ p, click, drag, wait, flush }) => {
  await p.evaluate(() => {
    let transfer
    document.execCommand = (command) => {
      if (command !== 'copy' || window.denyCopy) return false
      transfer = new DataTransfer()
      const event = new ClipboardEvent('copy', {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      })
      document.body.dispatchEvent(event)
      return event.defaultPrevented
    }
    document.addEventListener(
      'keydown',
      (e) => {
        if (!e.ctrlKey || !['x', 'c', 'v'].includes(e.key)) return
        e.preventDefault()
        if (e.key === 'v')
          document.body.dispatchEvent(
            new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer })
          )
      },
      true
    )
  })
  const paper = async () =>
    p.evaluate(async () => JSON.stringify((await import('./store.js')).doc.items))
  const before = await paper()
  const content = (json) => JSON.parse(json).map(({ id, ...item }) => item)
  await p.keyboard.press('v')
  await drag(10, 10, 960, 625)
  const count = await p.evaluate(async () => (await import('./drawing.js')).selection.size)
  assert.equal(count, 5, 'mixed selection')
  await p.evaluate(() => (window.denyCopy = true))
  await p.keyboard.press('Control+x')
  assert.equal(await paper(), before)
  await p.evaluate(() => (window.denyCopy = false))
  await p.keyboard.press('Control+x')
  assert.deepEqual((await flush())[1], [], 'cut mixed group')
  await p.keyboard.press('Control+v')
  assert.deepEqual(content(await paper()), content(before), 'paste original objects')
  await flush()
  await p.keyboard.press('Control+z')
  assert.deepEqual((await flush())[1], [])
  await p.keyboard.press('Control+z')
  assert.equal(await paper(), before, 'undo cut')
  await drag(10, 10, 960, 625)
  await p.keyboard.press('Control+c')
  await p.keyboard.press('Control+v')
  assert.equal((await flush())[1].length, 10)
  assert.equal(new Set(JSON.parse(await paper()).map((o) => o.id)).size, 10)
  await p.keyboard.press('Control+z')
  await flush()
  await click('.row.page:has-text("Scratchpad")')
  await wait(120)
  await p.keyboard.press('Control+v')
  assert.deepEqual(content(await paper()), content(before), 'paste across pages')
  assert.equal(await p.locator('#canvas image').count(), 1)
  await flush()
  await p.keyboard.press('Control+z')
  await flush()
  await click('.row.page:has-text("Bài 1")')
  await wait(120)
  assert.equal((await flush())[1].length, 5)
  await p.keyboard.press('p')
  console.log(
    'PASS: cut, undo cut, duplicate, mixed cross-page paste with images, failed copy retention.'
  )
}

exports.canvas = async ({ p, go, click, wait, shot, flush, enter }) => {
  await p.evaluate(() => document.getElementById('study')?.remove())
  await p.setViewportSize({ width: 1520, height: 948 })
  await p.keyboard.press('Control+Enter')
  await enter('Mechanics')
  await click('#zoom')
  await click('#popup button:has-text("100%")')
  const v = p.locator('#viewport'),
    h = p.locator('#horizontal'),
    y = p.locator('#vertical')
  const date = p.locator('#created')
  const stamp = await date.getAttribute('datetime')
  assert.ok(Number.isFinite(Date.parse(stamp)))
  await click('#pageTitle')
  const name = p.locator('#inlineName')
  assert.equal(await p.locator('#dialog').isVisible(), false)
  await name.fill('Discard')
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('#pageTitle').innerText(), 'Mechanics')
  await click('#pageTitle')
  await name.fill('Problem set 4')
  await p.keyboard.press('Enter')
  await name.waitFor({ state: 'detached' })
  for (const source of ['.tab.sel', '.row.page.sel']) {
    await p.locator(source).click({ button: 'right' })
    await click('#popup button:has-text("Rename")')
    assert.ok(await p.locator(source + ' #inlineName').isVisible())
    await p.keyboard.press('Escape')
  }
  assert.equal(await p.locator('#pageTitle').innerText(), 'Problem set 4')
  await flush()
  await go()
  assert.equal(await date.getAttribute('datetime'), stamp)
  assert.equal(await p.locator('#zoom').innerText(), '100%')
  assert.equal(await h.isVisible(), false)
  assert.equal(await y.isVisible(), false)
  await shot('Blank')
  await p.keyboard.press('p')
  await v.evaluate((e) => {
    e.dispatchEvent(new WheelEvent('wheel', { deltaX: 720, cancelable: true }))
    e.scrollTop = 1060
  })
  await wait(100)
  const box = await v.boundingBox()
  await p.mouse.move(box.x + box.width - 300, box.y + 450)
  await p.mouse.down()
  await p.mouse.move(box.x + box.width - 95, box.y + 516, { steps: 20 })
  await p.mouse.up()
  const start = async () => {
    await v.evaluate((e) => {
      e.scrollLeft = e.scrollTop = 0
    })
    await wait(80)
  }
  await start()
  const end = await p.evaluate(async () => {
    const o = (await import('./store.js')).doc.items.at(-1)
    return [o.x + o.w + o.size / 2 + 26, o.y + o.h + o.size / 2 + 42 + 104]
  })
  assert.equal(await h.isVisible(), true)
  assert.equal(await y.isVisible(), true)
  for (const [i, bar] of [h, y].entries()) {
    await start()
    const vertical = i === 1,
      d = vertical ? 'height' : 'width',
      pos = vertical ? 'y' : 'x'
    const size = await v.evaluate((e, isY) => (isY ? e.clientHeight : e.clientWidth), vertical)
    const range = Number(await bar.getAttribute('aria-valuemax'))
    assert.ok(Math.abs(range + size - end[i]) <= 1, 'range matches ink')
    const thumb = bar.locator('div')
    const track = await bar.boundingBox(),
      before = await thumb.boundingBox()
    const x = before.x + before.width / 2,
      cy = before.y + before.height / 2
    await p.mouse.move(x, cy)
    await p.mouse.down()
    const last = track[pos] + track[d] - before[d] / 2 + 1
    await p.mouse.move(vertical ? x : last, vertical ? last : cy, { steps: 13 })
    await wait(365)
    await p.mouse.up()
    await wait(60)
    const offset = await v.evaluate((e, isY) => (isY ? e.scrollTop : e.scrollLeft), vertical)
    assert.ok(offset > range, 'the viewport can move beyond last ink')
    assert.ok((await thumb.boundingBox())[d] < before[d] - 1, 'thumb shortens when extending')
    await start()
    assert.equal(Number(await bar.getAttribute('aria-valuemax')), range)
  }
  await v.evaluate((e) => {
    e.scrollLeft = 680
    e.scrollTop = 930
  })
  await wait(200)
  await p.mouse.move(110, 560)
  await shot('Scrollbars')
  await flush()
  await go()
  assert.deepEqual(await v.evaluate((e) => [e.scrollLeft, e.scrollTop]), [680, 930])
  await start()
  await click('#zoom')
  await click('#popup button:has-text("Fit content")')
  assert.equal(await h.isVisible(), false)
  console.log(
    'PASS: creation time, title rename, ink bounds, scroll thumb growth on both axes and pan restore.'
  )
}
