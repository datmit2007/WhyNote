import { test } from 'node:test'
import assert from 'node:assert/strict'
import { respond, reconcile, push, combine } from '../ui/exchange.js'

const img = { type: 'img', id: 'exercise', file: '1.png' }
const pc = { id: 'algebra', version: 1, paper: { gap: 59 }, items: [img] }
const host = { tag: 'one', name: 'Lesson', doc: pc, assets: { '1.png': 'YWJj', '2.png': 'c2VjcmV0' } }
const pen = { type: 'pen', id: 'answer', x: 41 }
const pad = { ...pc, items: [img, pen] }

test('send only referenced media, omit local state and skip unchanged revisions', () => {
  const first = respond({ ...host, path: 'private', zoom: 2 }, { op: 'get' })
  assert.deepEqual(first, { name: 'Lesson', tag: 'one', doc: pc, assets: { '1.png': 'YWJj' } })
  assert.deepEqual(respond(host, { op: 'get', known: ['1.png'] }).assets, {})
  assert.deepEqual(respond(host, { op: 'get', tag: 'one' }), { tag: 'one' })
  assert.throws(() => respond(host, { op: 'get', page: 'different' }))
})
test('push only the changed stroke, reject stale writes and handle lost replies', () => {
  const edit = push(pc, pad, host.assets, 'one')
  assert.deepEqual(edit.patch.put, [pen])
  assert.deepEqual(edit.assets, {})
  assert.deepEqual(respond(host, edit).doc, pad)
  assert.deepEqual(respond({ ...host, tag: 'two' }, edit), { retry: true })
  assert.deepEqual(reconcile(pc, pad, pad), pad)
  assert.equal(push(pad, pad, host.assets, 'two'), null)
})
test('recover offline edits and stop on edits to the same object', () => {
  const moved = { ...pc, items: [{ ...img, x: 45 }] }
  const merged = reconcile(pc, moved, pad)
  assert.deepEqual(merged.items, [...moved.items, pen])
  assert.throws(() => reconcile(pc, moved, { ...pc, items: [] }), /Conflicting/)
  assert.deepEqual(pc.items, [img])
})
test('reject invalid or colliding media and duplicate IDs', () => {
  assert.throws(() => combine({}, { '../1.png': 'YWJj' }))
  assert.throws(() => combine(host.assets, { '1.png': 'YQ==' }))
  assert.throws(() => combine({}, { '1.png': '!' }))
  assert.throws(() => reconcile(pc, pc, { ...pad, items: [pen, pen] }))
})

test('Pencil continues after Windows saved the first strokes but the reply was missed', () => {
  const page = { ...pc, items: [img] }
  let windows = pc
  // Force every pull to use the old checkpoint, including after reconnect.
  for (let batch = 0; batch < 30; batch++) {
    const added = Array.from({ length: 4 }, (_, i) => ({ ...pen, id: 'stroke-' + (4 * batch + i) }))
    page.items.push(...added)
    const merged = reconcile(pc, windows, page)
    assert.deepEqual(merged, page)
    assert.deepEqual(reconcile(pc, page, windows), page)
    const tag = 't' + batch
    const update = push(windows, merged, host.assets, tag)
    assert.deepEqual(update.patch.put, added)
    windows = respond({ ...host, doc: windows, tag }, update).doc
    assert.deepEqual(windows, page)
  }
})
test('shared ink is kept once and independent additions converge after a retry', () => {
  const a = { ...pen, id: 'a' }, b = { ...pen, id: 'b' }
  const left = { ...pad, items: [...pad.items, b] }
  const right = { ...pad, items: [...pad.items, a] }
  assert.deepEqual(reconcile(pc, left, right).items, [img, pen, a, b])
  assert.deepEqual(reconcile(pc, left, right), reconcile(pc, right, left))
  assert.throws(() => reconcile(pc, left, { ...pad, items: [img, b, pen] }), /Conflicting/)
  assert.throws(() => reconcile(pc, left, { ...pad, items: [img, { ...pen, x: 120 }] }), /Conflicting/)
})
