// IDs are scoped to a page. Two readers of the same legacy snapshot agree.
export function identify(page) {
  if (!page.id) page.id = crypto.randomUUID()
  const used = new Set()
  for (const [index, item] of page.items.entries()) {
    if (!item.id) item.id = 'legacy-' + index
    if (typeof item.id !== 'string' || used.has(item.id)) throw Error('Invalid or duplicate item ID.')
    used.add(item.id)
  }
  return page
}
