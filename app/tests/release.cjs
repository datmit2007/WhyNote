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
  await p.evaluate(() => {
    const bus = window.chrome.webview, post = bus.postMessage
    window.updateOps = []
    bus.postMessage = m => {
      if (!m.op.startsWith('update')) return post(m)
      updateOps.push(m.op)
      const payload = m.op === 'updateDownload' ? {error:'Download verification failed.'} :
        {result:{connected:true,available:true,version:'1.3'}}
      bus.dispatchEvent(new MessageEvent('message',{data:{seq:m.seq,...payload}}))
    }
  })
  await click('button:text-is("Connect GitHub")')
  await p.waitForSelector('button:text-is("Update now")')
  await shot('UpdateAvailable', '#dialog')
  await click('button:text-is("Update now")')
  await wait(100)
  assert.deepEqual(await p.evaluate(() => updateOps), ['updateConnect','updateDownload'])
  assert.match(await p.locator('article').innerText(),/verification failed/)
  assert.ok(!await p.evaluate(() => document.body.inert))
  assert.deepEqual(errors, [])
  console.log('PASS: speed persisted, private update setup, failed download stays editable.')
}
