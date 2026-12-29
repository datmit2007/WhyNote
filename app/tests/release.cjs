const assert = require('node:assert/strict')
module.exports = async ({ p, click, shot, wait, errors }) => {
  await click('#wifi')
  await shot('WiFiSpeed', '#popup')
  await click('#popup button:has-text("Sync settings")')
  assert.equal(await p.locator('.syncSpeed button svg').count(), 3)
  await click('.syncSpeed button:text-is("Per stroke")')
  await shot('Speed', '#dialog')
  await p.keyboard.press('Escape')
  await click('#wifi')
  await click('#popup button:has-text("Sync settings")')
  assert.equal(await p.locator('.syncSpeed [aria-pressed=true]').innerText(), 'Per stroke')
  await p.keyboard.press('Escape')
  await click('#settings')
  await click('#categories button:has-text("Updates")')
  await p.waitForSelector('button:text-is("Connect GitHub"):enabled')
  await shot('Updates', '#dialog')
  assert.doesNotMatch(await p.locator('article').innerText(), /Check now|Check for updates|Update now/i)
  await p.evaluate(() => {
    const bus = window.chrome.webview, post = bus.postMessage
    window.updateOps = []
    bus.postMessage = m => {
      if (!m.op.startsWith('update')) return post(m)
      updateOps.push(m.op)
      const payload = m.op === 'updateInstall' && window.installError ? {error:'Install failed.'} :
        m.op === 'updateDownload' && window.corrupt ? {error:'Download verification failed.'} :
        {result:{connected:true,available:true,version:'1.4',build:21}}
      bus.dispatchEvent(new MessageEvent('message',{data:{seq:m.seq,...payload}}))
    }
    window.corrupt = true
  })
  await click('button:text-is("Connect GitHub")')
  await wait(100)
  assert.deepEqual(await p.evaluate(() => updateOps), ['updateConnect','updateDownload'])
  assert.match(await p.locator('article').innerText(),/verification failed/)
  assert.ok(!await p.evaluate(() => document.body.inert))
  await p.keyboard.press('Escape')
  // Start a fresh updater against the stub. Hold the editor busy through
  // verification, then check save ordering and failed-install recovery.
  await p.evaluate(async () => {
    window.corrupt = false
    window.installError = true
    updateOps.length = 0
    const save = window.whyNoteSave
    window.whyNoteSave = async () => { await save(); updateOps.push('saved') }
    const updater = await import('./updates.js?launch')
    updater.autoCheck(() => window.readyToInstall)
    updater.autoCheck(() => true)
  })
  await wait(1900)
  assert.deepEqual(await p.evaluate(() => updateOps), ['updateCheck','updateDownload'])
  await p.evaluate(() => {window.readyToInstall = true})
  await p.waitForFunction(() => updateOps.includes('updateInstall'))
  assert.deepEqual(await p.evaluate(() => updateOps), ['updateCheck','updateDownload','saved','updateInstall'])
  await p.waitForFunction(() => !document.body.inert)
  await p.evaluate(async () => {
    updateOps.length = 0
    window.whyNoteSave = async () => { updateOps.push('save failed'); throw Error('Disk full') }
    const updater = await import('./updates.js?saveError')
    updater.autoCheck(() => true)
  })
  await p.waitForFunction(() => updateOps.includes('save failed') && !document.body.inert)
  assert.deepEqual(await p.evaluate(() => updateOps), ['updateCheck','updateDownload','save failed'])
  assert.deepEqual(errors, [])
  console.log('PASS: speed persisted, automatic startup update, busy editor, verification failure and save before install.')
}
