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
})

test('restarting a tablet restores two independent checkpoints and unsent edits', async t => {
  const {win, mac, pad, start} = await mesh(t)
  await start()
  link(pad,0).setSpeed('stroke')
  link(pad,1).setSpeed('continuous')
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
  assert.equal(link(mac,0).syncSpeed(),'continuous')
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
