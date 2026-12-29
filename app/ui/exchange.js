import { reconcileClocks } from './causal.js'
import { delta, merge, equal } from './sync.js'

// Exchange only the selected document and media it references. Never send
// editor state, clipboard contents, file paths or abandoned undo images.
export function media(doc, assets, known = []) {
  const result = {}
  const skip = new Set(known)
  for (const item of doc.items) {
    if (item.type !== 'img' || skip.has(item.file)) continue
    if (!/^[a-z0-9-]+\.(png|jpeg)$/.test(item.file) || !assets[item.file])
      throw Error('Missing image.')
    result[item.file] = assets[item.file]
  }
  return result
}
export function combine(assets, incoming) {
  const files = { ...assets }
  for (const [key, value] of Object.entries(incoming)) {
    if (!/^[a-z0-9-]+\.(png|jpeg)$/.test(key) || typeof value !== 'string' ||
        !/^[a-zA-Z0-9+/]+={0,2}$/.test(value)) throw Error('Invalid image.')
    if (files[key] && files[key] !== value) throw Error('An image ID was reused.')
    files[key] = value
  }
  return files
}
export function reconcile(base, pc, pad, winner, actor) {
  if (pc.stamps || pad.stamps || winner) return reconcileClocks(base, pc, pad, winner, actor)
  if (!base) {
    if (equal(pc, pad)) return pad
    throw Error('These copies have no common revision.')
  }
  const both = merge(base, base.id, delta(base, pc, base.id), delta(base, pad, base.id))
  if (both.conflicts) throw Error('Conflicting changes. Both pages were kept. Save a copy before resolving.')
  return both.page
}

// A Windows revision is valid only for one live page in one session.
// A delayed push can never overwrite an edit made after the pull.
export function respond(current, request) {
  const { tag, doc, assets, name } = current
  if (request.page && request.page !== doc.id) throw Error('Different page.')
  if (request.op === 'get') {
    if (request.tag === tag) return { tag }
    return { tag, name, doc, assets: media(doc, assets, request.known) }
  }
  if (request.op !== 'put' || request.page !== doc.id) throw Error('Invalid request.')
  if (request.tag !== tag) return { retry: true }
  const result = merge(doc, tag, delta(doc, doc, tag), request.patch)
  if (!result.page) throw Error('Conflicting update.')
  if (request.patch.stamps)
    result.page.stamps = { ...doc.stamps, ...request.patch.stamps }
  return { doc: result.page, assets: combine(assets, request.assets) }
}

export function push(pc, next, assets, tag) {
  if (equal(pc, next)) return null
  const known = pc.items.filter(o => o.type === 'img').map(o => o.file)
  const patch = delta(pc, next, tag)
  if (next.stamps) {
    const edits = Object.entries(next.stamps).filter(([key, clock]) => !equal(clock, pc.stamps?.[key]))
    if (edits.length) patch.stamps = Object.fromEntries(edits)
  }
  return { op: 'put', page: pc.id, tag, patch, assets: media(next, assets, known) }
}
