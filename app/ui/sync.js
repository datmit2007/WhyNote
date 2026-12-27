// Reference protocol for validated page snapshots. Media is transferred separately.
function index(page) {
  const items = new Map(page.items.map((item) => [item.id, item]))
  if (!page.id || items.size !== page.items.length || [...items.keys()].some((id) => !id))
    throw Error('Missing or duplicate ID')
  return items
}
export function equal(a, b) {
  if (a === b) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  )
}
export function delta(base, page, revision) {
  if (!revision || !base.id || page.id !== base.id || base.version !== 1 || page.version !== 1)
    throw Error('Different page or missing revision')
  const before = index(base),
    now = index(page)
  const retained = [...before.keys()].filter((id) => now.has(id))
  const reordered = !retained.every((id, i) => page.items[i].id === id)
  const patch = {
    page: base.id,
    revision,
    put: page.items.filter((o) => !equal(before.get(o.id), o)),
    remove: [...before.keys()].filter((id) => !now.has(id)),
  }
  if (reordered) patch.order = [...now.keys()]
  if (!equal(base.paper, page.paper)) patch.paper = page.paper
  return patch
}
// Both peers use the same common snapshot. On conflict neither page is replaced.
export function merge(base, revision, a, b) {
  const source = index(base)
  function changes(patch) {
    if (!revision || patch.page !== base.id || patch.revision !== revision)
      throw Error('Common snapshot required')
    const edits = new Map()
    for (const o of patch.put) {
      if (!o.id || edits.has(o.id)) throw Error('Invalid update')
      edits.set(o.id, o)
    }
    for (const id of patch.remove) {
      if (!source.has(id) || edits.has(id)) throw Error('Invalid removal')
      edits.set(id, null)
    }
    return edits
  }
  const left = changes(a),
    right = changes(b)
  const conflicts = []
  if (a.paper && b.paper && !equal(a.paper, b.paper)) conflicts.push('paper')
  for (const [id, value] of right) {
    if (left.has(id) && !equal(left.get(id), value)) conflicts.push(id)
  }
  if (conflicts.length) return { conflicts }
  const result = new Map(source)
  // Preserve each peer's z-order. Use a deterministic tie break for concurrent appends.
  const added = (m) => [...m.keys()].filter((id) => !source.has(id))
  const x = added(left),
    y = added(right)
  // A retry can include strokes already accepted by the peer, followed by
  // new strokes. Shared IDs must form an identical prefix. The item check
  // above has already ruled out different values for the same ID.
  let shared = 0
  while (shared < x.length && x[shared] === y[shared]) shared++
  if (x.slice(shared).some((id) => right.has(id))) return { conflicts: ['order'] }
  if (a.order && b.order && !equal(a.order, b.order)) return { conflicts: ['order'] }
  for (const edits of [x[shared] > y[shared] ? right : left, x[shared] > y[shared] ? left : right])
    for (const [id, item] of edits) {
      if (item) result.set(id, item)
      else result.delete(id)
    }
  let items = [...result.values()]
  const order = a.order ?? b.order
  if (order) {
    const ids = new Set(order)
    if (ids.size !== order.length) throw Error('Duplicate layer')
    items = [
      ...order.filter((id) => result.has(id)).map((id) => result.get(id)),
      ...items.filter((o) => !ids.has(o.id)),
    ]
  }
  return { page: { ...base, paper: a.paper ?? b.paper ?? base.paper, items } }
}
