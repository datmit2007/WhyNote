// Portable page identifiers are independent of each device's local file path.
export const leaf = path => path.split('/').at(-1)
export const under = (path, root) => !root || path.startsWith(root + '/')
export const mapped = (path, from, to, folder) =>
  (folder ? under(path, from) : path === from) ? to + path.slice(from.length) : path
export const label = link => link.alias || (link.keep ? link.path : leaf(link.path))
export const samePath = (a, b) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()

export function safePath(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || path.split('/').length > 12 ||
      path.split('/').some(p => !p || p.length > 100 || p.trim() !== p || p.endsWith('.') ||
        /[\\:*?"<>|\x00-\x1f]/.test(p) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p)))
    throw Error('Use a shorter, portable page name.')
  return path
}
export function uniquePath(path, pages) {
  const prefix = path.slice(0, path.length - leaf(path).length)
  for (let i = 2; ; i++) {
    const name = prefix + leaf(path).slice(0, 88) + ' (' + i + ')'
    if (!pages.some(p => samePath(p, name))) return name
  }
}
export function chooseName(base, windows, tablet) {
  if (windows === tablet || windows === base) return tablet
  if (tablet === base) return windows
  throw Error('Both devices renamed this page.')
}
export function moveLinks(state, from, to, folder) {
  for (const link of state.links) {
    const path = mapped(link.path, from, to, folder)
    if (link.path === path) continue
    link.path = path
    delete link.alias
    link.tag = crypto.randomUUID()
  }
  state.exclude = [...new Set(state.exclude.map(p => mapped(p, from, to, folder)))]
  if (folder) for (const rule of state.rules)
    if (rule.root) rule.root = rule.root === from ? to : mapped(rule.root, from, to, true)
}
export function unlink(state, link) {
  if (!state.removed.includes(link.key)) state.removed.push(link.key)
  if (link.path && !state.exclude.includes(link.path)) state.exclude.push(link.path)
  state.links = state.links.filter(o => o.key !== link.key)
}
export function scopePages(state, pages) {
  const known = new Set([...state.exclude, ...state.links.map(o => o.path)])
  return pages.filter(p => !known.has(p) && state.rules.some(r => under(p, r.root)))
}
export function sharedScope(state, path, folder = false) {
  const rule = state.rules?.find(r => !r.root) ||
    state.rules?.find(r => (folder && path === r.root) || under(path, r.root))
  if (!rule) return
  return !rule.root ? { kind: 'notebook' } :
    { kind: 'folder', root: rule.keep ? rule.root : null }
}

export function summary(state) {
  return state.links.map(l => ({
    id: l.id, key: l.key, name: label(l), keep: l.keep, tag: l.tag,
    scope: sharedScope(state, l.path),
    ack: l.ack, problem: !!l.problem, dirty: l.synced !== l.tag,
  }))
}
export function plan(local, remote, active) {
  const tasks = []
  const byID = new Map(local.map(l => [l.id, l]))
  const seen = new Set()
  for (const peer of remote) {
    seen.add(peer.id)
    const link = byID.get(peer.id)
    if (link?.problem || peer.problem) continue
    if (!link || link.synced !== link.tag || link.ack !== peer.tag || link.key !== peer.key)
      tasks.push({ link, peer })
  }
  for (const link of local)
    if (!link.problem && !seen.has(link.id)) tasks.push({ link })
  return tasks.sort((a, b) => Number(b.link?.path === active) - Number(a.link?.path === active))
}
