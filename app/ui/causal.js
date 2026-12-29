import { equal } from './sync.js'

// One version vector per changed object. A clock with no object is a deletion.
// Keep it even after both peers acknowledge it, since a third copy can be older.
function values(doc) {
  const entries = new Map([['paper', doc.paper]])
  for (const o of doc.items) {
    const key = 'i:' + o.id
    if (!o.id || entries.has(key)) throw Error('Invalid or duplicate item ID.')
    entries.set(key, o)
  }
  return entries
}
export function observe(page) {
  const snapshot = values(page)
  // Ink paths and text are strings. The editor replaces arrays on edits.
  for (const [key, obj] of snapshot) snapshot.set(key, { ...obj })
  return snapshot
}
function advance(doc, key, actor) {
  const stamps = doc.stamps ||= {}
  const clock = stamps[key] || {}
  stamps[key] = { ...clock, [actor]: (clock[actor] || 0) + 1 }
}
export function record(doc, before, actor) {
  const after = observe(doc)
  for (const [k, obj] of after)
    if (!equal(obj, before.get(k))) advance(doc, k, actor)
  for (const k of before.keys()) if (!after.has(k)) advance(doc, k, actor)
  return after
}
export function checkClocks(doc) {
  if (doc.stamps === undefined) return
  if (!doc.stamps || typeof doc.stamps !== 'object' || Array.isArray(doc.stamps))
    throw Error('Invalid page history.')
  for (const [key, clock] of Object.entries(doc.stamps)) {
    if ((key !== 'paper' && !key.startsWith('i:')) || !clock || typeof clock !== 'object' ||
        Array.isArray(clock) || !Object.keys(clock).length ||
        Object.entries(clock).some(([id, n]) => !/^[a-zA-Z0-9-]{1,80}$/.test(id) ||
          !Number.isSafeInteger(n) || n < 1)) throw Error('Invalid edit history.')
  }
}
function join(a, b) {
  const both = { ...a }
  for (const [key, n] of Object.entries(b || {})) both[key] = Math.max(both[key] || 0, n)
  return both
}
const conflict = () => { throw Error('Conflicting changes. Both pages were kept. Review the two copies.') }

// Merge two layer sequences in linear time. Existing layers keep their relative
// order. For unrelated runs (e.g. simultaneous pen strokes) break ties by ID.
function layers(left, right, result) {
  const lists = [left, right].map(p => p.items.map(o => o.id).filter(id => result.has('i:' + id)))
  const [a, b] = lists
  const x = new Set(a), y = new Set(b)
  let i = 0, j = 0
  const order = []
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) { order.push(a[i++]); j++; continue }
    if (y.has(a[i]) && x.has(b[j])) conflict()
    if (j === b.length || x.has(b[j]) || (i < a.length && !y.has(a[i]) && a[i] < b[j]))
      order.push(a[i++])
    else order.push(b[j++])
  }
  return order.map(id => result.get('i:' + id))
}

// A pair's checkpoint is only a fallback for legacy, unstamped data. Another
// pair can already have delivered a causally newer edit or undo of the same ID.
export function reconcileClocks(base, left, right, winner, actor) {
  if (left.id !== right.id || (base && base.id !== left.id)) throw Error('Different page.')
  const a = values(left), b = values(right), old = base && values(base)
  const result = new Map(), stamps = {}
  const keys = new Set([...a.keys(), ...b.keys(), ...Object.keys(left.stamps || {}),
    ...Object.keys(right.stamps || {})])
  for (const k of keys) {
    const l = a.get(k), r = b.get(k)
    const x = left.stamps?.[k], y = right.stamps?.[k]
    const both = x || y ? join(x, y) : undefined
    if (both) stamps[k] = both
    let value = l
    if (!equal(l, r)) {
      if (winner) {
        value = winner === 'pc' ? l : r
        advance({ stamps }, k, actor)
      } else if (both) {
        // A legacy 1.2 edit can predate this upgrade on just one device.
        // A missing clock alone cannot authorize overwriting that edit.
        if (old && ((!x && !equal(l, old.get(k))) || (!y && !equal(r, old.get(k))))) conflict()
        if (equal(x, y)) conflict()
        if (equal(both, y)) value = r
        else if (!equal(both, x)) conflict()
      } else if (old && equal(old.get(k), l)) value = r
      else if (!old || !equal(old.get(k), r)) conflict()
    }
    if (value) result.set(k, value)
  }
  const items = winner ? (winner === 'pc' ? left : right).items : layers(left, right, result)
  return { ...left, paper: result.get('paper'), items, stamps }
}
