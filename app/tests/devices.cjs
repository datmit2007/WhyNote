const assert = require('node:assert/strict')

// Render each native layout with disposable peers. No live pairing or network.
module.exports = async ({ p, click, shot, errors }) => {
  const kind = await p.evaluate(async () => {
    const ui = await import('./ui.js')
    return ui.isMac ? 'Mac' : ui.isIPad ? 'iPad' : 'Windows'
  })
  const area = '#popup'
  const action = name => click('#popup button[aria-label="' + name + '"]')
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
  await action('Sync settings')
  await shot(kind + 'Speed', '#dialog')
  await click('.syncSpeed button:text-is("Per stroke")')
  await p.keyboard.press('Escape')
  await click('#wifi')
  await p.locator('.syncDevices button').first().click()
  assert.ok((await p.locator('#popup').innerText()).includes('Standard'))
  await action('Sharing scope…')
  await shot(kind + 'Scope', '#dialog')
  assert.deepEqual(errors, [])
  console.log('PASS',kind,'device selection, per-peer pause, speed and sharing scope')
}
