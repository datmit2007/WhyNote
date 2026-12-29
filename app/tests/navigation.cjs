const assert = require('node:assert/strict')

// Exercise the real editor and keyboard against an isolated peer. Only the
// transport is replaced, so a successful undo must traverse the normal merge.
module.exports = async ({ p, wait, click, flush, errors }) => {
  const page = name => '[data-note="Notebook/' + name + '"]'
  const item = label => '#popup button:has-text("' + label + '")'
  const hold = async selector => {
    const r = await p.locator(selector).first().boundingBox()
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await p.mouse.down()
    await wait(600)
    await p.mouse.up()
    await p.waitForSelector('#popup')
  }
  const current = async name => {
    await p.waitForFunction(n => document.querySelector('#pageTitle').innerText === n, name)
  }
  const key = k => p.keyboard.press(k)
  await hold(page('Scratchpad'))
  await current('Example')
  await click(item('Export PDF'))
  await p.waitForSelector('#pdfView')
  assert.equal(await p.locator('#pdfView image').count(), 0)
  assert.equal(await p.locator('#dialogBody input[type=text]').inputValue(), 'Scratchpad')
  await key('Escape')
  await current('Example')
  await hold('#tree .row:not(.page)')
  assert.equal(await p.locator(item('New subfolder')).count(), 1)
  await key('Escape')
  await hold('.tab:not(.sel)')
  assert.equal(await p.locator(item('Close tab')).count(), 1)
  await key('Escape')
  await key('p')
  await key('Control+k')
  await p.locator('#search').fill('Scratch')
  await key('Escape')
  assert.equal(await p.locator('#canvas').getAttribute('data-tool'), 'pen')
  await click(page('Scratchpad'))
  await current('Scratchpad')
  await hold(page('Example'))
  await click(item('Rename'))
  await p.locator('#inlineName').fill('Renamed')
  await key('Enter')
  await p.waitForSelector('#inlineName', { state: 'detached' })
  await click('#back')
  await current('Renamed')
  await click('#forward')
  await current('Scratchpad')
  await hold(page('Renamed'))
  await click(item('Save a copy'))
  await click('#buttons .primary')
  await p.waitForSelector('#canvas image')
  await current('Renamed (2)')
  await click(page('Scratchpad'))
  await current('Scratchpad')
  await flush()
  const { device } = await import('./device.mjs')
  const pad = await device(true)
  try {
    await p.evaluate(async () => {
      const bus = window.chrome.webview
      const post = bus.postMessage
      const pending = new Map()
      window.fromTablet = text => new Promise(resolve => {
        const request = crypto.randomUUID()
        pending.set(request, resolve)
        bus.dispatchEvent(new MessageEvent('message', { data: { event: 'lan', request, text } }))
      })
      bus.postMessage = m => {
        if (!m.op.startsWith('lan')) return post(m)
        if (m.op === 'lanReply') {
          pending.get(m.request)(m.text)
          pending.delete(m.request)
        }
        bus.dispatchEvent(new MessageEvent('message', { data: { seq: m.seq, result: 'Test PC' } }))
      }
      const pc = await import('./peer.js')
      await pc.pair()
    })
    pad.target = { request: text => p.evaluate(s => window.fromTablet(s), text) }
    await pad.peer.pair('test')
    await hold(page('Scratchpad'))
    await click(item('Wi-Fi sync…'))
    await click('#popup button:has-text("Share…")')
    await click('#buttons .primary')
    await p.waitForSelector('#dialog', { state: 'hidden' })
    await pad.sync()
    await pad.sync()
    await pad.store.load('Notebook/Scratchpad')
    const pen = id => ({ id, type: 'pen', x: 30, y: 14, w: 40, h: 12, size: 3, color: '#ffffff', d: 'M0 0L40 12' })
    const add = (...ids) => {
      pad.store.doc.items.push(...ids.map(pen))
      pad.store.dirty()
    }
    add('first', 'second')
    await pad.sync()
    assert.equal((await flush())[1].length, 2)
    await key('Control+z')
    await pad.sync()
    assert.deepEqual(pad.store.doc.items.map(o => o.id), ['first'])
    await key('Control+y')
    await pad.sync()
    assert.deepEqual(pad.store.doc.items.map(o => o.id), ['first', 'second'])
    const box = await p.locator('#canvas').boundingBox()
    await p.mouse.move(box.x + 120, box.y + 60)
    await p.mouse.down()
    await p.mouse.move(box.x + 214, box.y + 96, { steps: 9 })
    await p.mouse.up()
    add('newest')
    await pad.sync()
    assert.equal((await flush())[1].length, 4)
    await key('Control+z')
    await pad.sync()
    assert.equal(pad.store.doc.items.length, 3)
    assert.ok(!pad.store.doc.items.some(o => o.id === 'newest'))
    await key('Control+z')
    await pad.sync()
    assert.deepEqual(pad.store.doc.items.map(o => o.id), ['first', 'second'])
    await click(page('Renamed'))
    await current('Renamed')
    add('background')
    await pad.sync()
    await click(page('Scratchpad'))
    await current('Scratchpad')
    await key('Control+z')
    await pad.sync()
    assert.deepEqual(pad.store.doc.items.map(o => o.id), ['first', 'second'])
    // The next local Pencil stroke may already exist when the PC undoes
    // a previous one. Reconcile it without resurrecting the undone stroke.
    add('concurrent')
    await key('Control+z')
    await pad.sync()
    await pad.sync()
    assert.deepEqual(pad.store.doc.items.map(o => o.id), ['first', 'concurrent'])
    assert.equal(pad.peer.state.issues.size, 0)
    for (const [mode, next] of [['Page', 'This folder'], ['Folder', 'Entire notebook'], ['Notebook']]) {
      assert.ok((await p.locator('#syncStatus').textContent()).endsWith(' · ' + mode))
      await click('#wifi')
      await click(item('Manage sharing'))
      assert.equal(await p.locator('#dialogBody .activeScope:disabled').count(), 1)
      assert.ok(await p.locator('#buttons .primary').isDisabled())
      if (!next) { await key('Escape'); break }
      await click('#dialogBody button:has-text("' + next + '")')
      await click('#buttons .primary')
      await p.waitForSelector('#dialog', { state: 'hidden' })
      await pad.sync()
      await pad.sync()
      assert.equal(pad.syncFiles.byPath('Notebook/Scratchpad').remoteScope.kind, next === 'This folder' ? 'folder' : 'notebook')
    }
    // Narrow this disposable PC's scope to the current folder. Cancel once
    // before moving the exercise privately and check the recipient's copy.
    await p.evaluate(async () => {
      const s = (await import('./peer.js')).sessions[0]
      s.files.settings().rules = [{root:'Notebook', keep:true}]
    })
    await pad.sync()
    for (const label of ['Cancel', 'Stop syncing']) {
      await hold(page('Scratchpad'))
      await click(item('Move to'))
      await click(item('WhyNote'))
      await p.waitForSelector('#dialog[aria-label="Move outside the shared folder?"]')
      await click('#buttons button:text-is("' + label + '")')
      await p.waitForSelector('#dialog', {state:'hidden'})
      assert.equal((await flush())[0],label === 'Cancel' ? 'Notebook/Scratchpad' : 'Scratchpad')
    }
    await pad.sync()
    await pad.sync()
    assert.ok(pad.pages.has('Notebook/Scratchpad'))
    assert.ok(!pad.pages.has('Scratchpad'))
    assert.ok(!pad.syncFiles.byPath('Notebook/Scratchpad'))
    await hold('[data-note="Scratchpad"]')
    await click(item('Rename'))
    await p.locator('#inlineName').fill('Xác suất')
    await key('Enter')
    await current('Xác suất')
    await key('Control+k')
    await p.locator('#search').fill('xac suat')
    assert.equal(await p.locator('#tree [data-note="Xác suất"]').count(), 1)
    assert.deepEqual(errors, [])
    console.log('PASS: private move, accent-free search, hold menus, background PDF and copy, search, history, mixed strokes, closed pages, synced Ctrl+Z / Ctrl+Y.')
  } finally { pad.close() }
}
