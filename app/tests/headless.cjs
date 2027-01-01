// Run with Node, Playwright and Edge. No interaction with a live application.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const fs = require('node:fs'),
  path = require('node:path'),
  readline = require('node:readline')
const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'WhyNote-test-'))
const app = path.resolve(__dirname, '..')
const shots = process.env.WHYNOTE_SHOTS || tmp
fs.writeFileSync(path.join(tmp, 'test-only'), '')
const exe = path.join(tmp, 'Check.exe')
execFileSync(
  path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [
    '/nologo',
    '/target:exe',
    '/out:' + exe,
    '/reference:System.Web.Extensions.dll,System.IO.Compression.dll,Microsoft.VisualBasic.dll',
    path.join(app, 'windows/Library.cs'),
    path.join(__dirname, 'Bridge.cs'),
  ],
  { windowsHide: true }
)
const child = spawn(exe, [], { windowsHide: true, cwd: tmp, stdio: ['pipe', 'pipe', 'inherit'] })
const replies = []
readline
  .createInterface({ input: child.stdout })
  .on('line', (line) => replies.shift()(JSON.parse(line)))
const io = (m) =>
  new Promise((resolve) => {
    replies.push(resolve)
    child.stdin.write(JSON.stringify(m) + '\n')
  })
async function test() {
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  try {
    const p = await browser.newPage({ viewport: { width: 1520, height: 948 } })
    p.setDefaultTimeout(4100)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await p.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://whynote.invalid' || !/^\/[\w.-]+$/.test(url.pathname))
        return route.abort()
      await route.fulfill({ path: path.join(app, 'ui', url.pathname) })
    })
    await p.exposeFunction('testHost', async (m) => {
      if (m.op === 'ready' || m.op === 'exit' || m.op === 'frame') return { result: true }
      if (m.op === 'updateCheck') return { result: { connected: false } }
      if (m.op === 'pdf') {
        await p.pdf({
          path: path.join(shots, m.name + '.pdf'),
          preferCSSPageSize: true,
          printBackground: true,
        })
        return { result: m.name + '.pdf' }
      }
      return io(m)
    })
    await p.addInitScript(() => {
      const bus = new EventTarget()
      window.chrome ||= {}
      window.chrome.webview = {
        addEventListener: bus.addEventListener.bind(bus),
        dispatchEvent: bus.dispatchEvent.bind(bus),
        postMessage: async (m) => {
          const reply = await window.testHost(m)
          bus.dispatchEvent(new MessageEvent('message', { data: { seq: m.seq, ...reply } }))
        },
      }
    })
    const wait = (ms) => p.waitForTimeout(ms)
    const shot = async (name, selector) => {
      await wait(120)
      const dst = { path: path.join(shots, name + '.png') }
      if (selector) await p.locator(selector).screenshot(dst)
      else await p.screenshot(dst)
    }
    const click = (s) => p.locator(s).first().click()
    const hover = async (s) => {
      await p.locator(s).hover()
      await wait(260)
    }
    const go = async () => {
      await p.goto('https://whynote.invalid/index.html')
      await p.waitForSelector('#canvas[width]')
      await p.evaluate(() => document.fonts.ready)
      await wait(180)
    }
    async function enter(s) {
      const field = p.locator('#tree #inlineName')
      if (await field.isVisible()) {
        assert.equal(await p.locator('#dialog').isVisible(), false)
        await field.fill(s)
        await field.press('Enter')
        await field.waitFor({ state: 'detached' })
        return
      }
      await p.locator('#dialogBody input').fill(s)
      await click('#buttons .primary')
      await p.waitForSelector('#dialog', { state: 'hidden' })
    }
    const flush = () =>
      p.evaluate(async () => {
        const m = await import('./store.js')
        await m.flush()
        await m.syncPrefs()
        return [m.path, m.doc.items.map((o) => o.type)]
      })
    await go()
    assert.equal(await p.locator('#pageTitle').innerText(), 'Example')
    assert.equal(await p.locator('#zoom').innerText(), '100%')
    assert.equal(await p.locator('#canvas image').getAttribute('width'), '1014')
    assert.equal((await p.locator('#canvas image').boundingBox()).width, 1014)
    if (process.env.WHYNOTE_AUTOMATIC) return await require('./automatic.cjs')({p,click,wait,shot,flush,errors})
    if (process.env.WHYNOTE_DEVICES)
      return await require('./devices.cjs')({ p, click, shot, errors })
    if (process.env.WHYNOTE_RELEASE)
      return await require('./release.cjs')({p, click, shot, wait, errors})
    if (process.env.WHYNOTE_MOVEMENT)
      return await require('./movement.cjs')({ p, click, wait, flush, errors, enter })
    if (process.env.WHYNOTE_NAV)
      return await require('./navigation.cjs')({ p, click, wait, flush, errors })
    if (process.env.WHYNOTE_COLORS)
      return await require('./colors.cjs')({ p, click, hover, shot, wait, go, flush })
    if (process.env.WHYNOTE_RULED)
      return await require('./ruled.cjs')({ p, click, shot, flush, go, enter })
    if (process.env.WHYNOTE_WRITING)
      return await require('./writing.cjs')({ p, click, wait, shot, flush, go, enter })
    assert.equal(await p.locator('#canvas').getAttribute('data-tool'), 'select')
    assert.equal(await p.locator('#canvas').evaluate((e) => getComputedStyle(e).cursor), 'default')
    await shot('WhyNote')
    await p.setViewportSize({ width: 2048, height: 1104 })
    await shot('Desktop')
    await p.locator('#railDir').hover()
    await p.waitForSelector('#tip')
    assert.equal(await p.locator('#tip').innerText(), 'Open notes folder')
    assert.equal(await p.locator('[title]').count(), 0)
    await shot('Tooltip')
    for (const mode of ['Light', 'Dark']) {
      for (const theme of ['Typewriter', 'Crimson', 'Lavender', 'Default']) {
        await click('#settings')
        await click('#dialogBody button:has-text("' + mode + '")')
        await click('#dialogBody button:has-text("' + theme + '")')
        if (theme === 'Typewriter') await shot(theme + 'Settings' + mode, '#dialog')
        if (theme === 'Default') await shot('Settings' + mode, '#dialog')
        await p.keyboard.press('Escape')
        await p.mouse.move(1400, 900)
        const result = await p.evaluate(async () => {
          const s = await import('./store.js')
          const axis = document.getElementById('canvas').querySelector('path[opacity="1"]')
          return [s.prefs.theme, s.prefs.mode, axis.obj.color, axis.getAttribute('stroke')]
        })
        assert.deepEqual(result.slice(0, 2), [theme, mode.toLowerCase()])
        assert.equal(result[2], '#f2ede5')
        assert.equal(result[2] === result[3], mode === 'Dark')
        await p.locator('#settings').evaluate((e) => e.blur())
        await shot(theme + mode)
      }
    }
    await p.setViewportSize({ width: 1520, height: 948 })
    await hover('#pen')
    await shot('Weights', '#popup')
    await p.mouse.move(120, 600)
    await wait(350)
    await require('./colors.cjs')({ p, click, hover, shot, wait, go, flush })
    await click('#settings')
    await shot('Settings', '#dialog')
    await click('#categories button:has-text("Paper")')
    await shot('Page', '#dialog')
    await p.keyboard.press('Escape')
    await click('#pdf')
    await shot('PDF', '#dialog')
    await p.locator('#dialogBody input[type=text]').fill('WhyNote-demo')
    await click('#buttons .primary')
    await p.waitForSelector('#dialog', { state: 'hidden' })
    await click('#newFolder')
    await shot('NewFolderInline', '#tree')
    await enter('Bài tập')
    await click('#new')
    await shot('NewPageInline', '#tree')
    await p.keyboard.press('Escape')
    assert.equal(await p.locator('#tree #inlineName').count(), 0)
    await click('#new')
    await enter('Toán')
    await p.keyboard.press('F2')
    await p.locator('#crumb #inlineName').fill('Bài 1')
    await p.keyboard.press('Enter')
    await p.waitForSelector('#inlineName', { state: 'detached' })
    assert.equal(await p.locator('#pageTitle').innerText(), 'Bài 1')
    await shot('NewPage')
    const canvas = await p.locator('#canvas').boundingBox()
    const drag = async (x, y, u, v) => {
      await p.mouse.move(x + canvas.x, y + canvas.y)
      await p.mouse.down()
      await p.mouse.move(u + canvas.x, v + canvas.y, { steps: 15 })
      await p.mouse.up()
    }
    await p.keyboard.press('p')
    await drag(108, 50, 300, 100)
    await click('#mark')
    await drag(90, 150, 215, 150)
    await click('#erase')
    await drag(125, 125, 125, 178)
    assert.equal((await flush())[1].length, 1)
    await p.keyboard.press('Control+z')
    await click('#line')
    await drag(100, 210, 380, 240)
    await p.keyboard.press('Shift+t')
    await p.mouse.click(canvas.x + 130, canvas.y + 257)
    const editor = p.locator('#paper #inlineText')
    assert.equal(await p.locator('#dialog').isVisible(), false)
    await editor.fill('Tiếng Việt · độ lệch chuẩn')
    await click('#textSizes button:text-is("22")')
    await p.keyboard.press('Enter')
    await p.keyboard.type('Test')
    await p.keyboard.press('Control+Enter')
    assert.equal(await p.locator('#canvas text tspan').count(), 2)
    await p.locator('#canvas text tspan').first().dblclick()
    await editor.fill('Discard')
    await p.keyboard.press('Escape')
    assert.equal(await p.locator('#canvas text tspan').count(), 2)
    await p.keyboard.press('Shift+t')
    await p.locator('#canvas text tspan').first().click()
    await editor.fill('Tiếng Việt · độ lệch chuẩn')
    await p.mouse.click(canvas.x + 30, canvas.y + 210)
    assert.equal(await p.locator('#canvas text tspan').count(), 1)
    await click('#select')
    await p.mouse.click(canvas.x + 41, canvas.y + 320)
    // Synthetic paste tests the event handler without touching the Windows clipboard.
    await p.evaluate(async () => {
      const c = document.createElement('canvas')
      c.width = 500
      c.height = 120
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, 500, 120)
      ctx.fillStyle = '#212121'
      ctx.font = '25px Quattro'
      ctx.fillText('WhyNote / Kiểm tra ảnh', 32, 60)
      const blob = await new Promise((r) => c.toBlob(r))
      const data = new DataTransfer()
      data.items.add(new File([blob], 'demo.png', { type: 'image/png' }))
      document.body.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data })
      )
    })
    await p.waitForSelector('#canvas image')
    await flush()
    assert.equal(await p.locator('[data-grip]').count(), 4)
    assert.equal(await p.locator('#canvas').getAttribute('data-tool'), 'select')
    await shot('Inserted')
    const image = p.locator('#canvas image')
    const bounds = () => image.boundingBox()
    const pasted = await p.evaluate(async () => (await import('./store.js')).doc.items.at(-1))
    assert.ok(Math.abs(pasted.x - 41) < 1 && Math.abs(pasted.y - 320) < 1)
    const gesture = async (id, dx, dy, free = dx < 0 || id !== 'handle') => {
      const hit = await p.locator('#' + id).boundingBox()
      const x = hit.x + hit.width / 2 - canvas.x,
        y = hit.y + hit.height / 2 - canvas.y

      if (free) await p.keyboard.down('Control')
      await drag(x, y, x + dx, y + dy)
      if (free) await p.keyboard.up('Control')
    }
    const rowTest = async (pattern, gap, zoom, bottom) => {
      await p.evaluate(
        async ({ pattern, gap, zoom }) => {
          const { doc } = await import('./store.js'),
            d = await import('./drawing.js')
          Object.assign(doc.paper, { pattern, gap })
          d.paperStyle()
          d.layout(zoom + '%')
        },
        { pattern, gap, zoom }
      )
      const img = await bounds(),
        board = await p.locator('#canvas').boundingBox()
      const scale = zoom / 100,
        step = pattern === 'grid' ? gap / 2 : gap
      const edge = img.y + (bottom ? img.height : 0) - board.y
      const target = (21 + Math.round((edge / scale - 21) / step + 1) * step) * scale
      const x = img.x + 60,
        y = img.y + 35
      await p.mouse.move(x, y)
      await p.mouse.down()
      await p.mouse.move(x, y + target - edge - 2)
      await p.mouse.up()
      const result = await bounds()
      assert.ok(
        Math.abs(result.y + (bottom ? result.height : 0) - board.y - target) < 0.5,
        pattern + ' ' + gap + ' ' + zoom
      )
      await p.keyboard.press('Control+z')
      await p.evaluate(async () => {
        const d = await import('./drawing.js'),
          s = await import('./store.js')
        d.choose('select')
        d.selection.add(s.doc.items.at(-1))
        d.layout('100%')
      })
    }
    await rowTest('lines', 42, 75, false)
    await rowTest('grid', 76, 100, true)
    await rowTest('lines', 59, 100, true)
    const photoStart = await bounds(),
      sheet = await p.locator('#canvas').boundingBox()
    const bottomY = photoStart.y + photoStart.height - sheet.y
    const rowY = 21 + 59 * (Math.round((bottomY - 21) / 59) - 1)
    const delta = rowY - bottomY + 3
    await gesture('handle', delta / 0.24, delta, false)
    const snapped = await bounds()
    assert.ok(Math.abs(snapped.y + snapped.height - sheet.y - rowY) < 0.5, 'resize to horizontal rule')
    assert.ok(Math.abs(snapped.height / snapped.width - 0.24) < 0.001)
    await p.keyboard.press('Control+z')
    await image.click()
    const before = await bounds()
    const originY = canvas.y
    canvas.y = before.y - 40
    await gesture('handle', -500, -120)
    const small = await bounds()
    assert.ok(Math.abs(small.width - (before.width - 500)) < 1)
    assert.ok(Math.abs(small.height / small.width - 0.24) < 0.001)
    assert.ok(Math.abs(before.width - 1115.4) < 1)
    await drag(110, 90, 605, 90)
    assert.ok(Math.abs((await bounds()).x + small.width - before.x - before.width) < 1)
    await drag(605, 90, 112, 90)
    assert.ok(Math.abs((await bounds()).x - before.x) < 1)
    await gesture('handle', 495, 119)
    assert.ok(Math.abs((await bounds()).width - before.width) < 1)
    await gesture('handle', -500, -120)
    await drag(110, 90, 178, 92)
    assert.ok(Math.abs((await bounds()).x - before.x - 68) < 1)
    for (const [id, dx, dy] of [
      ['topHandle', -50, 12],
      ['swHandle', 50, -12],
      ['nwHandle', 50, 12],
    ]) {
      const prev = await bounds()
      await gesture(id, dx, dy)
      const result = await bounds()
      assert.ok(Math.abs(result.width - prev.width + 50) < 1, id)
      assert.ok(Math.abs(result.height / result.width - 0.24) < 0.001)
    }
    await click('#hand')
    await drag(260, 110, 320, 130)
    assert.ok((await bounds()).x > before.x + 180)
    await shot('Resized')
    await click('#pen')
    await p.keyboard.down('Alt')
    await drag(320, 130, 380, 155)
    await p.keyboard.up('Alt')
    assert.equal((await flush())[1].at(-1), 'pen')
    await p.keyboard.press('Control+z')
    // A Pencil starts ink on the same image without moving it.
    const photo = await bounds()
    const penInput = await p.context().newCDPSession(p)
    for (const [type, n] of [
      ['mousePressed', 28],
      ['mouseMoved', 40],
      ['mouseMoved', 60],
      ['mouseReleased', 75],
    ]) {
      await penInput.send('Input.dispatchMouseEvent', {
        type,
        x: photo.x + n,
        y: photo.y + 46,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        pointerType: 'pen',
        clickCount: 1,
      })
    }
    await penInput.detach()
    assert.equal((await flush())[1].at(-1), 'pen')
    assert.deepEqual(await bounds(), photo)
    await p.keyboard.press('Control+z')
    canvas.y = originY
    await require('./editor.cjs').clipboard({ p, click, drag, wait, flush })
    await p.mouse.move(10, 550)
    await p.locator('#viewport').evaluate((e) => (e.scrollTop = 1800))
    await wait(100)
    await drag(88, 40, 330, 120)
    await hover('#paperOptions')
    await click('#popup button:has-text("Grid")')
    const expected = ['Bài tập/Bài 1', ['pen', 'mark', 'line', 'text', 'img', 'pen']]
    assert.deepEqual(await flush(), expected)
    await go()
    assert.deepEqual(await flush(), expected)
    const img = p.locator('#canvas image')
    assert.ok(Number(await img.getAttribute('x')) > 60)
    assert.ok(Number(await img.getAttribute('width')) < 600)
    await click('#pdf')
    await click('button:has-text("As on screen")')
    assert.equal(await p.locator('#pager span').innerText(), '1 / 2')
    await click('#pager button:last-child')
    await shot('Grid-preview', '#dialog')
    await p.locator('#dialogBody input[type=text]').fill('Grid-test')
    await click('#buttons .primary')
    await p.waitForSelector('#dialog', { state: 'hidden' })
    const f = path.join(tmp, 'Notes', 'Bài tập', 'Bài 1.wnote')
    await p.locator('#openPage').setInputFiles(f)
    await enter('Import')
    assert.deepEqual((await flush())[1], expected[1])
    await p.setViewportSize({ width: 980, height: 700 })
    await click('#collapse')
    await click('#zoom')
    await shot('Zoom', '#popup')
    await click('#popup button:has-text("Fit content")')
    await p.keyboard.press('Control+,')
    await shot('SmallSettings')
    assert.ok(
      await p.locator('#dialog article').evaluate((e) => e.clientHeight >= e.scrollHeight - 1),
      'settings fit at 980px'
    )
    await p.keyboard.press('Escape')
    await click('#pdf')
    await shot('SmallPdf')
    await p.keyboard.press('Escape')
    await p.evaluate(async () => {
      const w = await import('./drawing.js')
      w.layout('125%')
      const c = document.createElement('canvas')
      const blob = await new Promise((r) => c.toBlob(r))
      await w.addImage(new File([blob], 'narrow.png', { type: 'image/png' }))
    })
    const handle = await p.locator('#topHandle').boundingBox()
    assert.ok(
      handle.x + handle.width < 980 && handle.y > 110 && handle.y < 670,
      'upper-right resize handle visible'
    )
    await p.keyboard.press('Control+z')
    assert.ok((await io({ op: 'read', path: '../escape' })).error)
    assert.ok((await io({ op: 'new', path: 'Bài tập/Bài 1', doc: {}, assets: {} })).error)
    const external = new Date(Date.now() + 10000)
    fs.utimesSync(f, external, external)
    assert.ok((await io({ op: 'save', path: 'Bài tập/Bài 1', doc: {}, assets: {} })).error)
    await require('./canvas.cjs')({ p, click, wait, shot, flush, go })
    await require('./editor.cjs').canvas({ p, go, click, wait, shot, flush, enter })
    await require('./writing.cjs')({ p, click, wait, shot, flush, go, enter })
    await require('./ruled.cjs')({ p, click, shot, flush, go, enter })
    assert.deepEqual(errors, [])
    console.log(
      'PASS: drawing, color, erase, undo, typed text, paste, scale, move, .wnote save/reload/import, PDF, conflicts and paths.',
      shots
    )
  } finally {
    await browser.close()
  }
}
test()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => child.stdin.end())
