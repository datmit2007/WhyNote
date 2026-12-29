import { equal } from './sync.js'

// A single delivery can contain several Pencil strokes. Record only *new*
// ink as individual steps. Moves, erasures, split strokes and paper changes
// belong to the underlying revision and must undo together.
export function incomingSteps(before, after) {
  if (before.id !== after.id) throw Error('Different page.')
  const ids = new Set(before.items.map(o => o.id))
  const steps = [], retained = []
  for (const [index, o] of after.items.entries()) {
    if (!o.fragmentOf && !ids.has(o.id) && ['pen', 'mark', 'line'].includes(o.type))
      steps.push({ stroke: o, index })
    else retained.push(o)
  }
  if (!equal(before.paper, after.paper))
    steps.unshift({ items: before.items, paper: { ...before.paper } })
  else if (!equal(before.items, retained)) steps.unshift(before.items)
  return steps
}

// Only unchanged strokes can cross an incoming revision or a tab switch.
// Match by identity, not position. Another device may have inserted layers
// between two pen strokes. Never replay an entire old page over those edits.
const recent = new Map()
export function rememberStrokes(id, entries) {
  recent.delete(id)
  const steps = entries.filter(s => s.stroke).slice(-80)
  if (steps.length) recent.set(id, steps)
  if (recent.size > 8) recent.delete(recent.keys().next().value)
}
export function receivedStrokes(page) {
  const steps = recent.get(page.id)
  if (!steps?.length) return []
  const indices = new Map(page.items.map((o, i) => [o.id, i]))
  return steps.flatMap(({ stroke }) => {
    const index = indices.get(stroke.id)
    return index !== undefined && equal(page.items[index], stroke) ? [{ stroke, index }] : []
  })
}

export function toggleStroke(items, { stroke, index }, back) {
  if (back ? !equal(items[index], stroke) : items.some(o => o.id === stroke.id))
    throw Error('The stroke has changed.')
  const result = items.slice()
  if (back) result.splice(index, 1)
  else result.splice(index, 0, stroke)
  return result
}
