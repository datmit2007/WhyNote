import assert from 'node:assert/strict'
import { identify } from '../app/ui/identity.js'
import { delta, merge } from './sync.mjs'
const base = identify({ id: 'page', version: 1, paper: { gap: 59 }, items: [{ x: 20 }, { x: 50 }] })
assert.equal(base.items[0].id, 'legacy-0')
assert.throws(() => identify({ id: 'page', items: [{ id: 'x' }, { id: 'x' }] }))
const [one, two] = base.items
const patch = (items, paper = base.paper) =>
  JSON.parse(JSON.stringify(delta(base, { ...base, items, paper }, 'r1')))
const join = (x, y) => merge(base, 'r1', x, y)
const a = { id: 'a', x: 3 },
  b = { id: 'b', x: 12 },
  edited = { ...two, x: 51 }
const pc = patch([two, b]),
  pad = patch([one, edited, a], { gap: 76 })
const result = join(pc, pad)
assert.deepEqual(result, join(pad, pc))
assert.deepEqual(result.page.items, [edited, a, b])
assert.equal(result.page.paper.gap, 76)
assert.deepEqual(join(pc, pc).page.items, [two, b])
assert.deepEqual(join(patch([one, a, two]), patch([one, two])).page.items, [one, a, two])
assert.deepEqual(join(pad, patch([one])).conflicts, [two.id])
assert.deepEqual(join(pad, patch([one, { ...two, x: 77 }])).conflicts, [two.id])
assert.deepEqual(join(pad, patch([one, two], { gap: 42 })).conflicts, ['paper'])
assert.throws(() => join(pc, { ...pad, revision: 'r0' }))
assert.throws(() => join(pc, { ...pad, page: 'elsewhere' }))
console.log('PASS: legacy IDs, two peers, ordering, retries, edits, deletions and conflict handling')
