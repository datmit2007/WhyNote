const assert = require('node:assert/strict')

// Render each native layout with disposable peers. No live pairing or network.
module.exports = async ({ p, click, shot, errors }) => {
  const kind = await p.evaluate(async () => {
    const ui = await import('./ui.js')
    return ui.isMac ? 'Mac' : ui.isIPad ? 'iPad' : 'Windows'
  })
  const area = '#popup'
  const action = name => click('#popup button[aria-label="' + name + '"]')
  for (const id of ['#zoom', '#magnify']) {
    await click(id)
    await click('#popup button:text-is("150%"), #popup button:has-text("150%")')
    await p.locator(id).dblclick({delay:40})
    await p.waitForTimeout(320)
    assert.equal(await p.locator('#zoom').innerText(),'100%')
    assert.ok(await p.locator('#popup').isHidden())
  }
  if (kind !== 'iPad') {
    const tree = p.locator('#tree')
    const box = await tree.boundingBox()
    await tree.click({button:'right', position:{x:50,y:box.height - 30}})
    await shot(kind+'Sidebar','#popup')
    assert.deepEqual(await p.locator('#popup button').allInnerTexts(),['New page','New folder'])
    await click('#popup button:has-text("New folder")')
    await p.waitForSelector('#tree #inlineName')
    await p.keyboard.press('Escape')
  }
  await click('#wifi')
  await shot(kind + 'Connect', area)
  // Both a finger drag and a Pencil tap should dismiss the card without
  // changing the viewport, leaving a dot, or trapping the next pointer ID.
  const dismissed = await p.evaluate(async () => {
    const draw = await import('./drawing.js'), store = await import('./store.js')
    draw.choose('pen')
    const canvas = draw.canvas, box = canvas.getBoundingClientRect()
    const capture = canvas.setPointerCapture
    canvas.setPointerCapture = () => {}
    const n = store.doc.items.length, y = draw.view.scrollTop
    const gesture = kind => {
      for (const [type, dx] of [['pointerdown',0],['pointermove',35],['pointerup',42]])
        canvas.dispatchEvent(new PointerEvent(type, {pointerType:kind, pointerId:22, bubbles:true,
          cancelable:true, clientX:box.left+90+dx,clientY:box.top+120-dx,buttons:dx===42?0:1}))
    }
    const result = []
    for (const kind of ['touch','pen']) {
      gesture(kind)
      result.push(document.getElementById('popup').hidden && !draw.busy() &&
        store.doc.items.length===n && draw.view.scrollTop===y)
      if (kind==='touch') document.getElementById('wifi').click()
    }
    gesture('pen')
    result.push(store.doc.items.length===n+1)
    draw.step(true)
    canvas.setPointerCapture = capture
    return result
  })
  assert.deepEqual(dismissed, [true,true,true])
  await click('#wifi')
  if (kind === 'Mac') {
    await action('Pair with Windows')
    await shot(kind + 'Enter', area)
    await action('Pair with iPad')
  }
  await p.evaluate(async () => {
    const { sessions } = await import('./peer.js')
    const store = await import('./store.js')
    const ui = await import('./ui.js')
    // Keep the mock connection state frozen between screenshots.
    for (const s of sessions) {
      const name = s.slot ? (ui.isMac ? 'Office PC' : 'MacBook Air') : ui.isIPad ? 'Office PC' : 'iPad Air'
      Object.assign(s.files.settings(), { name, peer: crypto.randomUUID(), disconnected: false })
      s.state.selecting = true
      s.state.phase = s.slot ? 'offline' : 'online'
      s.files.linkPage(store.doc.id, store.path, true)
    }
    window.dispatchEvent(new Event('wifiState'))
  })
  await shot(kind + 'Links', area)
  assert.equal(await p.locator('.syncDevices button').first().getAttribute('aria-pressed'),'true')
  await p.locator('.syncDevices button').nth(1).click()
  await shot(kind + 'Offline', area)
  assert.match(await p.locator('#syncStatus').innerText(), /^Pending · (Office PC|iPad Air)$/)
  assert.equal(await p.locator('#wifi').getAttribute('data-sync'),'online')
  await p.evaluate(async () => {
    const { sessions } = await import('./peer.js')
    const store = await import('./store.js')
    const current = sessions[0].files.byPath(store.path)
    current.synced = current.tag
    window.dispatchEvent(new Event('wifiState'))
  })
  assert.match(await p.locator('#syncStatus').innerText(), /^Synced · (Office PC|iPad Air)$/)
  await shot(kind + 'Partial', '#status')
  await action('Pause sync')
  const flags = () => p.evaluate(async () => (await import('./peer.js')).sessions.map(s => !!s.files.settings().paused))
  assert.deepEqual(await flags(), [false,true])
  await action('Resume sync')
  assert.deepEqual(await flags(), [false,false])
  const slider = p.locator('.speedRail input')
  const rail = p.locator('.speedRail')
  const knob = p.locator('.speedKnob')
  const track = await rail.boundingBox()
  const move = fraction => p.mouse.move(track.x + track.width * fraction, track.y + track.height / 2)
  const position = async () => {
    const rect = await knob.boundingBox()
    return (rect.x + rect.width / 2 - track.x) / track.width
  }
  const speedChanges = () => p.evaluate(async () =>
    (await import('./peer.js')).sessions[1].files.settings().speed?.clock || 0)
  const before = await speedChanges()
  await move(0)
  await p.mouse.down()
  await move(.13)
  assert.ok(Math.abs(await position() - .13) < .015)
  await move(.32)
  assert.ok(Math.abs(await position() - 1/3) < .012)
  // A peer update must not interrupt this drag or send an intermediate mode.
  await p.evaluate(async () => {
    const peer = (await import('./peer.js')).sessions[0]
    peer.state.phase = 'retrying'
    window.dispatchEvent(new Event('wifiState'))
  })
  await move(.54)
  assert.ok(Math.abs(await position() - .54) < .015)
  assert.equal(await speedChanges(), before)
  await move(.89)
  await p.mouse.up()
  await p.waitForTimeout(225)
  assert.ok(Math.abs(await position() - 1) < .01)
  assert.equal(await speedChanges(), before + 1)
  assert.equal(await slider.inputValue(), '3')
  await click('.syncSpeed button:text-is("Eco")')
  await slider.focus()
  await p.keyboard.press('ArrowRight')
  assert.equal(await slider.inputValue(), '2')
  await click('.syncSpeed button:text-is("Instant")')
  assert.equal(await slider.inputValue(), '3')
  await shot(kind + 'Speed', '#popup')
  if (kind === 'iPad') {
    const toggle = p.locator('.hoverOption')
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  }
  const flow = p.locator('.speedFlow')
  const sparks = p.locator('.speedFlash')
  assert.equal(await sparks.count(), 1)
  assert.equal(await sparks.evaluate(c => getComputedStyle(c).pointerEvents), 'none')
  const moving = () => flow.locator('canvas').evaluate(async canvas => {
    const snapshots = new Set()
    for (let i = 0; i < 5; i++) {
      await new Promise(r => setTimeout(r, 130))
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      const signature = pixels.reduce((sum, v, i) => sum + v * (i + 1), 0)
      if (signature) snapshots.add(signature)
    }
    return snapshots.size
  })
  await sparks.waitFor({ state: 'detached' })
  assert.equal(await moving(), 5)
  // Step the actual effect through the short arcs, full return and final wave.
  // No moving border should light the perimeter of the settings panel.
  const phases = await p.evaluate(async () => {
    const { discharge } = await import('./lightning.js')
    const panel = document.querySelector('.speedPanel')
    const rail = panel.querySelector('.speedRail')
    const raf = window.requestAnimationFrame
    let next
    try {
      window.requestAnimationFrame = f => { next = f }
      discharge(panel, rail)
      const c = panel.querySelector('.speedFlash')
      const ctx = c.getContext('2d')
      const scan = ms => {
        next(ms)
        const { width, height } = c
        const data = ctx.getImageData(0, 0, width, height).data
        let min = width, max = -1, mass = 0, moment = 0
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 50) continue
          const x = (i >> 2) % width, y = Math.floor((i >> 2) / width)
          if (y < height * .12 || y > height * .88) throw Error('Flash outside rail')
          mass += data[i]
          moment += x * data[i]
          min = Math.min(min, x)
          max = Math.max(max, x)
        }
        return [min / width, max / width, moment / (width * mass)]
      }
      next(0)
      const result = [scan(200), scan(535), scan(680), scan(3460)]
      next(4200)
      return c.isConnected ? [] : result
    } finally { window.requestAnimationFrame = raf }
  })
  assert.equal(phases.length, 4)
  // Follow the bright center, ignoring the occasional trailing spark.
  assert.ok(phases[0][2] > .65 && phases[1][2] < .45)
  for (const [left, right] of phases.slice(2)) assert.ok(left < .26 && right > .74)
  await click('.syncSpeed button:text-is("Per stroke")')
  assert.equal(await sparks.count(), 0)
  await p.waitForTimeout(2050)
  assert.equal(await moving(), 5)
  const [width, height, visible] = await flow.evaluate(el => [
    el.offsetWidth, el.offsetHeight, el.parentNode.offsetWidth,
  ])
  assert.ok(height >= 9 && Math.abs(width - visible * 2 / 3) < 1)
  await click('.syncSpeed button:text-is("Instant")')
  await click('.syncSpeed button:text-is("Instant")')
  assert.equal(await sparks.count(), 1)
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await sparks.waitFor({ state: 'detached' })
  await click('.syncSpeed button:text-is("Per stroke")')
  await click('.syncSpeed button:text-is("Instant")')
  assert.equal(await slider.inputValue(), '3')
  assert.equal(await sparks.count(), 0)
  assert.ok(await flow.locator('canvas').isHidden())
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  for (const theme of ['Typewriter','Crimson','Lavender','Default']) {
    await p.evaluate(({theme,kind}) => {
      document.body.dataset.theme = theme
      if (kind === 'Mac') document.body.dataset.mode = 'light'
    }, {theme,kind})
    await click('.syncSpeed button:text-is("Eco")')
    await p.waitForTimeout(205)
    await click('.syncSpeed button:text-is("Instant")')
    await p.waitForTimeout(205)
    await shot(kind + theme, '.speedPanel')
  }
  await sparks.waitFor({ state: 'detached' })
  assert.equal(await moving(), 5)
  await action('Sync settings')
  await shot(kind + 'Preferences', '#dialog')
  await p.keyboard.press('Escape')
  await click('#wifi')
  await p.locator('.syncDevices button').first().click()
  assert.equal(await slider.inputValue(), '1')
  await click('.syncSpeed button:text-is("Manual")')
  assert.ok(await p.locator('#syncNow').isVisible())
  await click('.syncSpeed button:text-is("Eco")')
  assert.ok(await p.locator('#syncNow').isHidden())
  await action('Manage sharing')
  await shot(kind + 'Scope', '#dialog')
  assert.deepEqual(errors, [])
  console.log('PASS',kind,'device selection, per-peer pause, speed and sharing scope')
}
