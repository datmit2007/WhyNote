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
  const track = await slider.boundingBox()
  await p.mouse.move(track.x + 12, track.y + track.height / 2)
  await p.mouse.down()
  await p.mouse.move(track.x + track.width - 12, track.y + track.height / 2, {steps:12})
  await p.mouse.up()
  assert.equal(await slider.inputValue(), '2')
  await click('.syncSpeed button:text-is("Standard")')
  await slider.focus()
  await p.keyboard.press('ArrowRight')
  assert.equal(await slider.inputValue(), '1')
  await click('.syncSpeed button:text-is("Per stroke")')
  assert.equal(await slider.inputValue(), '2')
  await shot(kind + 'Speed', '#popup')
  const flow = p.locator('.speedFlow')
  const sparks = p.locator('.speedPanel canvas')
  assert.equal(await sparks.count(), 1)
  assert.equal(await sparks.evaluate(c => getComputedStyle(c).pointerEvents), 'none')
  const duration = () => flow.locator('i').first().evaluate(i => i.getAnimations()[0].effect.getTiming().duration)
  const fast = await duration()
  await click('.syncSpeed button:text-is("Continuous")')
  assert.equal(await sparks.count(), 0)
  assert.ok(await duration() > fast)
  await p.waitForTimeout(250)
  const [width, height, visible] = await flow.evaluate(el => [
    el.offsetWidth, el.offsetHeight, el.parentNode.offsetWidth,
  ])
  assert.ok(height >= 9 && Math.abs(width - visible / 2) < 1)
  await click('.syncSpeed button:text-is("Per stroke")')
  await click('.syncSpeed button:text-is("Per stroke")')
  assert.equal(await sparks.count(), 1)
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await sparks.waitFor({ state: 'detached' })
  await click('.syncSpeed button:text-is("Continuous")')
  await click('.syncSpeed button:text-is("Per stroke")')
  assert.equal(await slider.inputValue(), '2')
  assert.equal(await sparks.count(), 0)
  assert.equal(await flow.evaluate(el => el.getAnimations({subtree:true}).length), 0)
  await p.emulateMedia({ reducedMotion: 'no-preference' })
  for (const theme of ['Typewriter','Crimson','Lavender','Default']) {
    await p.evaluate(({theme,kind}) => {
      document.body.dataset.theme = theme
      if (kind === 'Mac') document.body.dataset.mode = 'light'
    }, {theme,kind})
    await click('.syncSpeed button:text-is("Standard")')
    await p.waitForTimeout(205)
    await click('.syncSpeed button:text-is("Per stroke")')
    await p.waitForTimeout(205)
    await shot(kind + theme, '.speedPanel')
  }
  await sparks.waitFor({ state: 'detached' })
  await action('Sync settings')
  await shot(kind + 'Preferences', '#dialog')
  await p.keyboard.press('Escape')
  await click('#wifi')
  await p.locator('.syncDevices button').first().click()
  assert.equal(await slider.inputValue(), '0')
  await action('Sharing scope…')
  await shot(kind + 'Scope', '#dialog')
  assert.deepEqual(errors, [])
  console.log('PASS',kind,'device selection, per-peer pause, speed and sharing scope')
}
