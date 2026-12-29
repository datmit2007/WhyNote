import { test } from 'node:test'
import assert from 'node:assert/strict'
import { incomingSteps, toggleStroke, receivedStrokes, rememberStrokes } from '../ui/remoteUndo.js'

const pen = id => ({ id, type: 'pen', d: 'M0 0L8 9' })
const page = (...items) => ({ id: 'exam', items, paper: { gap: 60 } })

test('a batch keeps layer order when undoing and redoing strokes', () => {
  const a = pen('a'), b = pen('b'), c = pen('c')
  const before = page(b), after = page(a, b, c)
  const steps = incomingSteps(before, after)
  assert.equal(steps.length, 2)
  let items = after.items
  for (const entry of [...steps].reverse()) items = toggleStroke(items, entry, true)
  assert.deepEqual(items, before.items)
  for (const entry of steps) items = toggleStroke(items, entry, false)
  assert.deepEqual(items, after.items)
  assert.deepEqual(incomingSteps(after, structuredClone(after)), [])
})

test('an eraser split and a newly drawn stroke are separate steps', () => {
  const before = page(pen('a'), pen('b'))
  const after = page({ ...pen('a'), d: 'M0 0L1 2' }, { ...pen('piece'), fragmentOf: 'a' }, pen('next'))
  const steps = incomingSteps(before, after)
  assert.equal(steps.length, 2)
  assert.equal(steps[1].stroke.id, 'next')
  assert.deepEqual(steps[0], before.items)
})

test('cached undo rejects a changed or unrelated page', () => {
  const after = page(pen('a'))
  const steps = incomingSteps(page(), after)
  rememberStrokes('exam', steps)
  assert.equal(receivedStrokes(structuredClone(after)).length, 1)
  assert.equal(receivedStrokes(page(pen('b'))).length, 0)
  assert.throws(() => toggleStroke(page(pen('b')).items, steps[0], true))
  assert.throws(() => incomingSteps(after, { ...after, id: 'elsewhere' }))
})

test('undo skips remotely moved ink and preserves new unrelated layers after a tab switch', () => {
  const a = pen('a'), b = pen('b'), c = pen('c')
  rememberStrokes('exam', incomingSteps(page(), page(a,b)))
  const after = page(c, a, { ...b, x: 42 })
  const steps = receivedStrokes(after)
  assert.equal(steps.length, 1)
  assert.deepEqual(toggleStroke(after.items, steps[0], true), [c, { ...b, x:42 }])
})
