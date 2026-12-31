import { test } from 'node:test'
import assert from 'node:assert/strict'
import { device } from './device.mjs'

const page = 'Stats/Exam'
const ink = id => ({ id, type: 'pen', x: 0, y: 3, w: 42, h: 12, color: '#ffffff', size: 3, d: 'M0 0L42 12' })
const link = (d, i) => d.peer.sessions[i]
const share = (d, i, path = page) => link(d, i).files.sharePage(path, true)
const add = (d, id) => { d.store.doc.items.push(ink(id)); d.store.dirty() }
const erase = (d, id) => {
  d.store.doc.items = d.store.doc.items.filter(o => o.id !== id)
  d.store.dirty()
}
const connect = (to, slot = 0) => ({ request: text => to.request(text, slot) })
async function mesh(t) {
  const win = await device(), mac = await device(false, true), pad = await device(true)
  const all = [win, mac, pad]
  t.after(() => all.forEach(d => d.close()))
  pad.targets = [connect(win), connect(mac)]
  mac.targets[1] = connect(win, 1)
  for (const [host, slot, client, index] of [[win,0,pad,0],[mac,0,pad,1],[win,1,mac,1]]) {
    await link(host, slot).pair()
    await link(client, index).pair('test')
  }
  const edges = [() => pad.sync(0), () => pad.sync(1), () => mac.sync(1)]
  async function drain(order = [0,1,2], rounds = 5) {
    for (let i = 0; i < rounds; i++) for (const k of order) await edges[k]()
  }
  async function start() {
    await win.syncFiles.ensureFolder('Stats')
    await win.store.create(page)
    await win.store.load(page)
    add(win, 'base')
    await share(win, 0)
    await share(win, 1)
    await drain([0,2])
    await share(pad, 1)
    await drain()
    await pad.store.load(page)
    await mac.store.load(page)
  }
  async function verify(ids, path = page) {
    for (const d of all) {
      await d.store.flush()
      for (const s of d.peer.sessions) {
        assert.deepEqual([...s.state.issues.values()], [])
        const l = s.files.byPath(path)
        assert.ok(l && l.synced === l.tag)
      }
      const saved = d.pages.get(path)
      assert.deepEqual(saved.doc.items.map(o => o.id).sort(), ids.slice().sort())
      assert.deepEqual(saved, win.pages.get(path))
      assert.equal([...d.pages.values()].filter(p => p.doc.id === saved.doc.id).length, 1)
    }
  }
  return { win, mac, pad, all, drain, start, verify, edges }
}

for (const order of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) {
  test('three devices converge after independent offline edits, replay and undo ' + order, async t => {
    const {win, mac, pad, start, drain, verify} = await mesh(t)
    await start()
    add(win,'w')
    add(mac,'m')
    add(pad,'p')
    await drain(order)
    await verify(['base','w','m','p'])
    erase(win,'p')
    add(pad,'more')
    erase(mac,'base')
    await drain(order)
    await verify(['w','m','more'])
    add(win,'p')
    await drain(order)
    await verify(['w','m','more','p'])
  })
}
test('offline Windows cannot block iPad ↔ Mac, late third edge cannot revive a deleted stroke', async t => {
  const {win, mac, pad, start, drain, verify} = await mesh(t)
  await start()
  add(pad,'transient')
  await drain([0])
  const old = pad.targets[0]
  pad.targets[0] = {request:async()=>{throw Error('Offline')}}
  pad.time += 12000
  await pad.sync(0)
  erase(pad,'transient')
  add(mac,'mac')
  await drain([1])
  assert.equal(pad.peer.state.phase, 'offline')
  assert.equal(link(pad,1).state.phase, 'online')
  assert.deepEqual(mac.store.doc, pad.store.doc)
  pad.targets[0] = old
  await drain([2,1,0])
  await verify(['base','mac'])
  await link(pad,0).disconnect(true)
  assert.equal(link(pad,1).state.phase, 'online')
  assert.ok(pad.pages.has(page))
  add(pad,'via-mac')
  await drain([1,2])
  assert.ok(win.store.doc.items.some(o => o.id === 'via-mac'))
})
test('relay changes on a closed page, keep private pages and media separate, survive lost acknowledgement', async t => {
  const {win, mac, pad, start, drain, verify} = await mesh(t)
  await start()
  await pad.store.create('Private')
  await pad.store.load('Private')
  mac.store.assets['a.png'] = 'YWJj'
  mac.store.doc.items.push({ type:'img', file:'a.png', id:'problem', w:10,h:10,x:20,y:20 })
  mac.store.dirty()
  const target = pad.targets[0]
  let drop = true
  pad.targets[0] = {request: async text => {
    const result = await target.request(text)
    if (drop && JSON.parse(text).op === 'put') { drop = false; throw Error('lost acknowledgement') }
    return result
  }}
  await drain([1,0])
  assert.ok(!drop)
  assert.ok(win.pages.get(page).assets['a.png'])
  await drain()
  await verify(['base','problem'])
  assert.equal(win.pages.has('Private') || mac.pages.has('Private'), false)
  assert.equal(pad.store.path,'Private')
})
test('simultaneous changes to the same object require review, recovery copies stay local', async t => {
  const {win, mac, pad, start, drain} = await mesh(t)
  await start()
  win.store.doc.items[0].x = 10
  win.store.dirty()
  mac.store.doc.items[0].x = 20
  mac.store.dirty()
  await drain([2])
  const session = link(mac,1)
  const issue = session.state.issues.get(mac.store.doc.id)
  assert.match(issue.message,/Conflicting/)
  assert.equal(win.store.doc.items[0].x, 10)
  assert.equal(mac.store.doc.items[0].x, 20)
  await session.resolve(issue.peer, 'local')
  await drain([2,0,1])
  assert.equal(win.pages.get(page + ' (Recovery)').doc.items[0].x,10)
  assert.equal(mac.pages.get(page + ' (Recovery)').doc.items[0].x,20)
  assert.equal(pad.pages.size,1)
  assert.equal(pad.store.doc.items[0].x,20)
  assert.deepEqual(pad.store.doc,win.store.doc)
})
test('three connections can race to deliver one UUID and move its folder while offline', async t => {
  const {win, pad, mac, edges, drain, verify} = await mesh(t)
  await win.syncFiles.ensureFolder('Stats')
  await win.store.create(page)
  await win.store.load(page)
  add(win, 'first')
  await share(win,0)
  await share(win,1)
  await drain([0])
  await share(pad,1)
  await Promise.all(edges.map(f => f()))
  await drain()
  await verify(['first'])
  await win.host('move',{path:'Stats',to:'Math',folder:true})
  win.store.relocate('Stats','Math',true)
  await win.store.scan()
  await drain([0,1])
  await drain([2,1,0])
  await verify(['first'],'Math/Exam')
  assert.deepEqual([...mac.folders],['Math'])
  await pad.store.load('Math/Exam')
  await win.syncFiles.ensureFolder('Term')
  await win.host('move', { path: 'Math', to: 'Term/Math', folder: true })
  win.store.relocate('Math', 'Term/Math', true)
  await win.store.scan()
  add(pad, 'offline')
  await drain([2])
  await drain([1,0,2])
  await verify(['first', 'offline'], 'Term/Math/Exam')
  for (const d of [win, mac, pad]) assert.deepEqual([...d.folders].sort(), ['Term', 'Term/Math'])
})

test('restarting a tablet restores two independent checkpoints and unsent edits', async t => {
  const {win, mac, pad, start} = await mesh(t)
  await start()
  link(pad,0).setSpeed('stroke')
  link(pad,1).setSpeed('standard')
  add(pad,'next')
  await pad.store.flush()
  assert.equal(pad.history.size,2)
  const back = await device(true,false,pad)
  t.after(() => back.close())
  back.targets = [connect(win),connect(mac)]
  await new Promise(r => setImmediate(r))
  await back.store.load(page)
  for (let i=0;i<5;i++) {
    await back.sync(0)
    await back.sync(1)
    await mac.sync(1)
  }
  for (const d of [back,win,mac]) {
    assert.deepEqual(d.store.doc.items.map(o => o.id),['base','next'])
    for (const s of d.peer.sessions) assert.equal(s.state.issues.size,0)
  }
  assert.equal(link(win,0).syncSpeed(),'stroke')
  assert.equal(link(mac,0).syncSpeed(),'standard')
})
test('forget and pair again after an unlinked rename, no duplicate on the host', async t => {
  const {win, mac, pad, start, drain} = await mesh(t)
  await start()
  for (const [d,i] of [[pad,0],[win,0],[mac,1],[win,1]]) await link(d,i).disconnect(true)
  await win.host('move',{path:page,to:'New name'})
  win.store.relocate(page,'New name',false)
  await win.store.scan()
  await link(win,0).pair()
  await link(pad,0).pair('test')
  await share(pad,0)
  await drain([0])
  assert.equal(win.pages.size,1)
  assert.equal(win.syncFiles.byPath('New name').id,pad.store.doc.id)
  assert.equal(link(pad,1).files.settings().peer,mac.store.prefs.wifi.self)
})
test('a third peer can clear stale conflict warnings after a decision elsewhere', async t => {
  const {win, mac, pad, start, drain, verify} = await mesh(t)
  await start()
  win.store.doc.items[0].x = 12
  win.store.dirty()
  mac.store.doc.items[0].x = 21
  mac.store.dirty()
  await drain()
  const s = link(mac,1)
  await s.resolve(s.state.issues.get(mac.store.doc.id).peer,'other')
  await drain([2,0,1],8)
  await verify(['base'])
  assert.equal(pad.store.doc.items[0].x,12)
})
test('per-stroke race and stale replies converge with no extra ink after idle rounds', async t => {
  const {win,mac,pad,start,drain,verify,edges,all} = await mesh(t)
  await start()
  for (const d of all) for (const s of d.peer.sessions) s.setSpeed('stroke')
  await drain()
  const expected = ['base']
  for (let round=0;round<30;round++) {
    const id = 'burst-' + round
    add(all[round%3], id)
    expected.push(id)
    if (round % 5 === 4) {
      const d = all[(round+1)%3], last = d.store.doc.items.at(-1).id
      if (expected.includes(last)) { erase(d,last); expected.splice(expected.indexOf(last),1) }
    }
    await Promise.all(edges.map(f => f()))
  }
  await drain()
  await verify(expected)
  const tags = all.flatMap(d=>d.peer.sessions.map(s=>s.files.byPath(page).tag))
  await drain()
  assert.deepEqual(all.flatMap(d=>d.peer.sessions.map(s=>s.files.byPath(page).tag)), tags)
})

test('legacy single-pair preferences upgrade without sharing an extra page or accepting an old writer', async t => {
  const legacy = await device()
  const pad = await device(true)
  t.after(() => { legacy.close(); pad.close() })
  pad.target = legacy
  await legacy.peer.pair()
  await pad.peer.pair('test')
  await legacy.store.create(page)
  await legacy.syncFiles.sharePage(page,true)
  await pad.sync()
  const first = legacy.syncFiles.settings()
  delete first.other
  delete first.known
  const next = await device(false,false,legacy)
  t.after(() => next.close())
  assert.equal(next.syncFiles.settings().peer, pad.store.prefs.wifi.self)
  assert.equal(next.syncFiles.byPath(page).key, first.links[0].key)
  assert.equal(link(next,1).files.settings().links.length,0)
  const reply = await next.request(JSON.stringify({ op:'hello', version:2, device:first.peer }))
  assert.match(JSON.parse(reply).error,/1.3/)
  pad.target=next
  await pad.store.load(page)
  add(pad,'after-upgrade')
  await pad.sync()
  await pad.sync()
  assert.equal(next.pages.size,1)
  assert.equal(next.pages.get(page).doc.items[0].id,'after-upgrade')
})

test('deleting a same-named page keeps both folder rules and sends future pages once', async t => {
  const { win, pad, mac, drain } = await mesh(t)
  await win.syncFiles.ensureFolder('Math')
  await win.store.create('Math')
  await win.store.create('Math/First')
  for (const s of win.peer.sessions) {
    s.files.settings().rules.push({ root: 'Math', keep: true })
    await s.files.sharePage('Math', true)
    await s.files.sharePage('Math/First', true)
  }
  await drain()
  win.pages.delete('Math')
  win.window.dispatchEvent(new CustomEvent('notebookTrash', { detail: { path: 'Math', folder: false } }))
  await win.store.scan()
  await win.store.create('Math/Next')
  await win.sync(0)
  await win.sync(1)
  await drain()
  for (const d of [mac, pad]) {
    assert.deepEqual([...d.pages.keys()].sort(), ['Math', 'Math/First', 'Math/Next'])
    assert.deepEqual(d.pages.get('Math/Next'), win.pages.get('Math/Next'))
  }
  for (const s of win.peer.sessions) assert.equal(s.files.settings().rules[0].root, 'Math')
})

test('private move stops both outgoing paths before either peer learns the new name', async t => {
  const { win, mac, pad, start, drain } = await mesh(t)
  await start()
  const to = 'Private/Exam'
  await win.host('move', { path: page, to })
  win.window.dispatchEvent(new CustomEvent('stopPage', { detail: { path: page, to } }))
  win.store.relocate(page, to, false)
  await win.store.scan()
  add(win, 'private')
  add(mac, 'public')
  await drain([1,2,0])
  for (const d of [mac, pad]) {
    assert.equal(d.pages.has(to), false)
    assert.deepEqual(d.pages.get(page).doc.items.map(o => o.id), ['base','public'])
    assert.equal(d.pages.size, 1)
  }
  assert.deepEqual(win.store.doc.items.map(o => o.id), ['base','private'])
})

test('a large exercise survives partial upload, lost final reply and two competing delivery paths', async t => {
  const { win, mac, pad, drain, verify } = await mesh(t)
  const data = { doc: pad.store.blank(), assets: { 'exam.png': 'QUJD'.repeat(4400000) } }
  data.doc.items.push({id:'image', type:'img', x:41, y:22, w:200, h:175, file:'exam.png'})
  await pad.store.create(page, data)
  await share(pad,0)
  const target = pad.targets[0]
  let fail = 1, parts = 0
  pad.targets[0] = { request: async text => {
    assert.ok(Buffer.byteLength(text) <= 16777216)
    const m = JSON.parse(text)
    if (m.op === 'piece' && ++parts === 2) { fail++; throw Error('interrupted') }
    const response = await target.request(text)
    if (m.op === 'complete' && fail === 2) { fail++; throw Error('reply lost') }
    return response
  } }
  await pad.sync(0)
  assert.equal(win.pages.size,0)
  await pad.sync(0)
  assert.equal(fail,3)
  assert.equal(win.pages.size,1)
  await share(win,1)
  await share(pad,1)
  await drain([2,0,1])
  await verify(['image'])
  assert.equal(mac.pages.get(page).assets['exam.png'],data.assets['exam.png'])
  for (const d of [pad, mac, win]) await d.store.load(page)
  add(mac,'mac')
  add(win,'win')
  add(pad,'pad')
  await drain([1,0,2])
  await verify(['image','mac','win','pad'])
})

test('three-way teaching session with outages, background copies, delayed replies and erasures', async t => {
  const { all, win, mac, pad, start, drain, verify, edges } = await mesh(t)
  await start()
  const expected = new Set(['base'])
  for (const s of pad.peer.sessions) s.setSpeed('stroke')
  link(mac,1).setSpeed('stroke')
  for (let i = 0; i < 48; i++) {
    const writer = all[i % 3]
    const id = 's' + (7919 * i % 997)
    add(writer, id)
    expected.add(id)
    if (i % 5 === 4) {
      const victim = writer.store.doc.items[0].id
      erase(writer, victim)
      expected.delete(victim)
    }
    if (i % 8 === 0) await Promise.all(edges.map(run => run()))
    else if (i % 4 !== 0) await edges[i % 3]()
  }
  await drain([2,1,0], 12)
  await verify([...expected])
  for (const d of [win, mac, pad]) assert.equal(d.pages.size, 1)
})

test('entire notebook delivers a new Windows exercise once after the iPad rejoins through Mac', async t => {
  const { all, win, mac, pad, drain, verify, edges } = await mesh(t)
  for (const [owner, slot] of [[win,0],[win,1],[mac,0]])
    link(owner,slot).files.settings().rules.push({root:'', keep:true})
  await drain()
  await win.syncFiles.ensureFolder('Stats')
  await win.store.create(page)
  await win.store.load(page)
  add(win,'exercise')
  // The iPad is away. Let Mac receive the closed page, then leave Windows offline.
  for (let i=0;i<4;i++) { await win.sync(1); await edges[2]() }
  assert.equal(mac.pages.get(page).doc.id,win.store.doc.id)
  assert.equal(pad.pages.size,0)
  for (let i=0;i<4;i++) { await mac.sync(0); await edges[1]() }
  await pad.store.load(page)
  add(pad,'solution')
  add(win,'hint')
  for (let i=0;i<5;i++) {
    await win.sync(0)
    await Promise.all(edges.map(run => run()))
  }
  await drain([2,0,1])
  await verify(['exercise','solution','hint'])
  for (const d of all) assert.deepEqual([...d.pages.keys()], [page])
})

test('iPad rediscovers the paired Mac by service and keeps using it when address and name fail', async t => {
  const { mac, pad } = await mesh(t)
  const target = pad.targets[1], routes = []
  const cfg = link(pad,1).files.settings(), identity = cfg.peer
  assert.equal(cfg.macService, true)
  pad.targets[1] = { request: async (text, _, name, service) => {
    routes.push(service ? 'service' : name ? 'name' : 'address')
    if (!service) throw Error('network changed')
    return target.request(text)
  }}
  await mac.store.create('Class')
  await share(mac,0,'Class')
  await pad.sync(1)
  assert.equal(cfg.route, 'service', 'try Bonjour within the first reconnect pass')
  for (let i=0;i<5;i++) await pad.sync(1)
  assert.deepEqual(routes.slice(0,3),['address','name','service'])
  assert.ok(routes.slice(2).every(r => r === 'service'))
  assert.equal(cfg.route, 'service')
  assert.equal(cfg.peer, identity)
  assert.deepEqual(pad.pages.get('Class'), mac.pages.get('Class'))
})

test('a revision during a large Mac download discards the partial copy and delivers the latest exercise once', async t => {
  const { mac, pad } = await mesh(t)
  const data = { doc: mac.store.blank(), assets: { 'exam.png': 'QUJD'.repeat(4200000) } }
  data.doc.items.push({id:'image',type:'img',x:41,y:22,w:200,h:175,file:'exam.png'})
  await mac.store.create('Lesson', data)
  await mac.store.load('Lesson')
  await share(mac,0,'Lesson')
  const target = pad.targets[1]
  let count = 0
  pad.targets[1] = { request: async text => {
    const m = JSON.parse(text)
    const response = await target.request(text)
    assert.ok(Buffer.byteLength(response) <= 16777216)
    if (m.op === 'readPiece' && ++count === 1) add(mac,'revision')
    return response
  }}
  await pad.sync(1)
  assert.ok(count > 0)
  assert.equal(pad.pages.size,0)
  for (let i=0;i<4;i++) await pad.sync(1)
  assert.equal(pad.pages.size,1)
  assert.deepEqual(pad.pages.get('Lesson'),mac.pages.get('Lesson'))
  assert.equal(pad.pages.get('Lesson').doc.items[1].id,'revision')
  assert.equal(link(pad,1).state.issues.size,0)
})

test('Instant ink previews are bidirectional, ephemeral and scoped to one pair and page', async t => {
  const {win, mac, pad, all, start, drain, verify} = await mesh(t)
  await start()
  const frames = all.map(d => {
    const list = []
    d.window.addEventListener('remoteInk', e => {
      if (e.detail.frame) list.push(e.detail.frame.id)
    })
    return list
  })
  link(pad, 0).setSpeed('instant')
  link(pad, 1).setSpeed('stroke')
  await drain()
  async function draw(d, id, page = d.store.doc.id) {
    d.window.dispatchEvent(new CustomEvent('inkPreview', { detail: { ...ink(id), page } }))
    await new Promise(resolve => setImmediate(resolve))
    d.window.dispatchEvent(new Event('inkLift'))
  }
  await draw(pad, 'private', 'unshared')
  await draw(pad, 'exam')
  await draw(win, 'feedback')
  assert.deepEqual(frames, [['exam'], [], ['feedback']])
  await verify(['base'])
  add(pad, 'exam')
  add(win, 'feedback')
  await drain()
  await verify(['base', 'exam', 'feedback'])
  link(pad, 0).setSpeed('stroke')
  await drain()
  await draw(pad, 'after')
  assert.deepEqual(frames, [['exam'], [], ['feedback']])
})

test('Manual holds edits until either end explicitly requests a pass', async t => {
  const { win, pad, start, drain } = await mesh(t)
  await start()
  link(pad,0).setSpeed('manual')
  await drain([0])
  assert.equal(link(win,0).syncSpeed(), 'manual')
  add(pad,'first')
  await drain([0])
  assert.equal(win.store.doc.items.length, 1)
  link(pad,0).syncNow()
  await drain([0])
  assert.equal(win.store.doc.items.length, 2)
  add(win,'second')
  await drain([0])
  assert.equal(pad.store.doc.items.length, 2)
  link(win,0).syncNow()
  await drain([0])
  assert.equal(pad.store.doc.items.length, 3)
  assert.equal(link(win,0).state.requested, false)
  add(pad,'third')
  await drain([0])
  assert.equal(win.store.doc.items.length, 3)
  link(win,0).setSpeed('standard')
  await drain([0])
  assert.equal(win.store.doc.items.length, 4)
})
for (const propagate of [true, false]) test('offline third device and page deletion, propagate=' + propagate, async t => {
  const { win, mac, pad, start, drain } = await mesh(t)
  await start()
  await win.host('trash', { path: page })
  win.window.dispatchEvent(new CustomEvent('notebookTrash', {detail: {path:page, folder:false, propagate}}))
  win.store.unload()
  await win.store.scan()
  await drain([0])
  assert.equal(pad.pages.has(page), !propagate)
  assert.equal(mac.pages.has(page), true)
  await drain([1])
  await drain()
  for (const d of [mac,pad]) assert.equal(d.pages.has(page), !propagate)
  assert.equal(win.pages.size,0)
})
test('Instant only shares hover by opt-in, streams edits and trims long path tails', async t => {
  const { win, pad, start, drain, verify } = await mesh(t)
  await start()
  link(pad,0).setSpeed('instant')
  await drain()
  const frames = [], sizes = []
  win.window.addEventListener('remoteInk', e => { if (e.detail.frame) frames.push(e.detail.frame) })
  const target = pad.targets[0]
  pad.targets[0] = {request(text) {
    const m = JSON.parse(text)
    if (m.lane === 'push' && m.d) sizes.push(m.d.length)
    return target.request(text)
  }}
  async function send(data) {
    pad.window.dispatchEvent(new CustomEvent('inkPreview', {detail: {...data, page:pad.store.doc.id}}))
    await new Promise(resolve => setImmediate(resolve))
  }
  const hover = { type:'hover', visible:true, x:21, y:30 }
  await send(hover)
  assert.equal(frames.length,0)
  link(win,0).setSpeed('instant',true)
  await drain()
  await send(hover)
  await send({type:'edit',hide:['base'],show:[]})
  const d = 'M0 1' + 'L15 20'.repeat(2048)
  await send({...ink('long'), d})
  await send({...ink('long'), d:d+'L30 40'})
  assert.deepEqual(frames.map(f => f.type), ['hover','edit','pen','pen'])
  assert.equal(frames.at(-1).d,d+'L30 40')
  assert.deepEqual(sizes,[d.length,6])
  await verify(['base'])
})

test('Manual transfers a new shared page and waits again before deleting it', async t => {
  const { win, pad, drain } = await mesh(t)
  link(win,0).setSpeed('manual')
  await drain([0])
  await win.store.create('Manual')
  await share(win,0,'Manual')
  await drain([0])
  assert.equal(pad.pages.size, 0)
  link(win,0).syncNow()
  await drain([0])
  assert.equal(pad.pages.size, 1)
  for (const d of [win,pad]) {
    const l = link(d,0).files.byPath('Manual')
    assert.equal(l.synced,l.tag)
  }
  await win.host('trash',{path:'Manual'})
  win.window.dispatchEvent(new CustomEvent('notebookTrash',{detail:{path:'Manual',folder:false,propagate:true}}))
  await win.store.scan()
  await drain([0])
  assert.equal(pad.pages.size, 1)
  link(pad,0).syncNow()
  await drain([0])
  assert.equal(pad.pages.size, 0)
})
