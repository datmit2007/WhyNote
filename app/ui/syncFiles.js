import { host, $, isIPad, toast } from './ui.js'
import * as store from './store.js'
import { busy, redrawRemote } from './drawing.js'
import { label, safePath, samePath, uniquePath, moveLinks, under, unlink } from './links.js'
import { incomingSteps, receivedStrokes, rememberStrokes } from './remoteUndo.js'
import { combine } from './exchange.js'

export const retry = new Error('Editor busy')
export const settings = () => store.prefs.wifi
export const byID = id => settings().links.find(l => l.id === id)
export const byPath = path => settings().links.find(l => l.path === path)
const uuid = () => crypto.randomUUID()
let hooks, pending
export function changed() {
  store.remember()
  window.dispatchEvent(new Event('wifiState'))
}
export function initFiles(options) {
  hooks = options
  store.prefs.wifi ||= {
    self: uuid(), links: [], removed: [], exclude: [], rules: [], auto: true, keep: true,
  }
  const cfg = settings()
  cfg.folderMoves ||= []
  cfg.receipts ||= []
  cfg.peerFolders ||= []
  // A tag is valid for a running editor, never assume a page was unchanged
  // after a restart or an external change while the editor was closed.
  for (const l of settings().links) l.tag = uuid()
  window.addEventListener('notebookEdit', () => {
    const l = byPath(store.path)
    if (!l) return
    l.tag = uuid()
    changed()
  })
  window.addEventListener('notebookMove', ({ detail }) => {
    const { from, to, folder, remote } = detail
    if (folder && !remote && cfg.peer) {
      const shared = cfg.links.some(l => l.keep && under(l.path, from)) ||
        cfg.rules.some(r => r.keep && (r.root === from || under(from, r.root))) ||
        cfg.peerFolders.includes(from)
      if (shared) cfg.folderMoves.push({ id: uuid(), from, to })
    }
    moveLinks(cfg, from, to, folder)
    changed()
  })
  window.addEventListener('notebookTrash', ({ detail }) => {
    const l = byPath(detail)
    if (l) unlink(settings(), l)
    settings().rules = settings().rules.filter(r => r.root !== detail)
    changed()
  })
}
export function writing(path) {
  return hooks.blocked() || !!$('inlineName') ||
    (path === store.path && (busy() || !!$('inlineText') || !!store.error))
}
// Serialize local file operations, never wait on the network to switch tabs.
export async function settled() {
  while (pending) await pending.catch(() => {})
}
export async function fileTask(work) {
  if (pending || hooks.blocked() || $('inlineName')) throw retry
  pending = Promise.resolve().then(work)
  try { return await pending } finally { pending = null }
}
export function check(link, tag) {
  if (byID(link.id) !== link || (tag && tag !== link.tag) || writing(link.path)) throw retry
}
export function subset(doc, assets) {
  const used = {}
  for (const item of doc.items) if (item.type === 'img') used[item.file] = assets[item.file]
  return { doc, assets: used }
}
export async function read(path, migrate = false) {
  if (writing(path)) throw retry
  if (store.path === path) {
    await store.flush()
    if (writing(path) || store.path !== path) throw retry
    return { doc: structuredClone(store.doc), assets: { ...store.assets } }
  }
  const data = await host('read', { path })
  const legacy = !data.doc.id || data.doc.items.some(o => !o.id)
  store.validate(data)
  if (legacy && migrate) await host('save', { path, ...subset(data.doc, data.assets) })
  return data
}
export async function snapshot(l) {
  const tag = l.tag
  check(l)
  const data = await read(l.path)
  check(l, tag)
  if (data.doc.id !== l.id) throw Error('A different page now occupies this location.')
  return { ...data, tag, name: label(l) }
}
export async function write(l, data, expected, previous) {
  check(l, expected)
  if (data.doc.id !== l.id) throw Error('Different page.')
  store.validate(data)
  if (store.path === l.path) {
    const before = store.doc
    store.applyRemote(data)
    const tag = l.tag
    redrawRemote(before)
    await store.flush()
    return tag
  }
  await host('save', { path: l.path, ...subset(data.doc, data.assets) })
  if (!isIPad && previous)
    rememberStrokes(l.id, receivedStrokes(previous).concat(incomingSteps(previous, data.doc)))
  l.tag = uuid()
  changed()
  return l.tag
}
export function linkPage(id, path, keep, key = uuid()) {
  if (!id || byID(id) || byPath(path)) throw Error('This page is already linked.')
  const state = settings()
  state.exclude = state.exclude.filter(p => p !== path)
  const link = { id, path, keep, key, tag: uuid() }
  state.links.push(link)
  changed()
  return link
}
export async function sharePage(path, keep) {
  if (byPath(path)) return byPath(path)
  if (store.path === path) store.dirty()
  const { doc } = await read(path, true)
  const l = linkPage(doc.id, path, keep)
  l.origin = true
  return l
}
export async function ensureFolder(path) {
  if (!path) return
  safePath(path)
  let dir = ''
  for (const part of path.split('/')) {
    dir = store.join(dir, part)
    if (store.library.folders.includes(dir)) continue
    await host('folder', { path: dir })
    store.library.folders.push(dir)
  }
}
// Rename a shared directory before filling missing paths. Never relocate a
// private page or merge two existing directories blindly. In a mixed folder
// the regular page-by-page reconciliation moves only linked files.
export async function receiveFolderMove({ from, to }, remoteLinks) {
  safePath(from)
  safePath(to)
  const cfg = settings()
  if (store.parent(from) !== store.parent(to) || !store.library.folders.includes(from) ||
      store.library.folders.some(f => f !== from && samePath(f, to))) return
  const pages = store.library.pages.filter(p => under(p, from))
  const known = new Set(cfg.peerFolders)
  for (const path of pages) {
    const l = byPath(path)
    if (!l?.keep || !remoteLinks.some(remote => remote.key === l.key &&
        remote.id === l.id && remote.keep)) return
    for (let dir = store.parent(path); dir; dir = store.parent(dir)) known.add(dir)
  }
  if (!known.has(from) && !cfg.rules.some(r => r.keep && (from === r.root || under(from, r.root)))) return
  if (store.library.folders.some(f => under(f, from) && !known.has(f) &&
      !cfg.rules.some(r => r.keep && (f === r.root || under(f, r.root))))) return
  if (under(store.path, from)) {
    if (writing(store.path)) throw retry
    await store.flush()
    if (writing(store.path)) throw retry
  }
  try {
    await host('move', { path: from, to, folder: true })
  } catch {
    toast('Could not rename ' + from + '. Syncing linked pages separately.')
    return
  }
  store.relocate(from, to, true, true)
  await store.scan()
  hooks.refresh()
}
export async function renameLinked(l, name) {
  safePath(name)
  if (label(l) === name) return
  const to = l.keep ? name : store.join(store.parent(l.path), store.title(name))
  if (store.library.pages.some(p => samePath(p, to) && p !== l.path))
    throw Error('A page already uses the new name.')
  await ensureFolder(store.parent(to))
  check(l)
  const from = l.path
  if (from === store.path) await store.flush()
  check(l)
  await host('move', { path: from, to, folder: false })
  store.relocate(from, to, false)
  await store.scan()
  hooks.refresh()
}
export async function checkpoint(l, base, name) {
  const text = JSON.stringify({ base, path: l.path, name })
  await host('lanCheckpoint', { page: l.id, text })
}
export async function history(id) {
  if (!isIPad) return null
  const saved = await host('lanCheckpoint', { page: id })
  if (!saved) return null
  const info = JSON.parse(saved)
  if (info.base.id !== id) throw Error('Invalid link history.')
  return info
}
export async function receivePage(peer, data, keepBoth) {
  if (typeof peer.id !== 'string' || !peer.id || peer.id !== data.doc?.id ||
      typeof peer.key !== 'string' || !peer.key) throw Error('Invalid invitation.')
  data.assets = combine({}, data.assets)
  store.validate(data)
  const name = safePath(peer.name)
  let path = name
  const old = await history(peer.id)
  // Reuse a build 8/9 copy only after checking its ID, never by name alone.
  if (old && store.library.pages.includes(old.path) && (await read(old.path)).doc.id === peer.id) {
    const l = linkPage(peer.id, old.path, peer.keep, peer.key)
    if (!old.name && old.path !== name && !store.library.pages.some(p => samePath(p, name))) {
      await renameLinked(l, name)
    }
    return l
  }
  if (store.library.pages.some(p => samePath(p, path))) {
    const present = store.library.pages.find(p => samePath(p, path))
    const local = await read(present)
    if (local.doc.id === peer.id && !byPath(present))
      return linkPage(peer.id, present, peer.keep, peer.key)
    if (!keepBoth) throw Error('Name already used. Keep both copies?')
    path = uniquePath(path, store.library.pages)
  }
  await ensureFolder(store.parent(path))
  await store.create(path, data)
  const l = linkPage(peer.id, path, peer.keep, peer.key)
  if (path !== name) l.alias = name
  if (isIPad) await checkpoint(l, data.doc, name)
  hooks.refresh()
  toast('Received ' + store.title(path), 'Open', () => hooks.open(path))
  return l
}
export async function backup(l) {
  const data = await snapshot(l)
  const stem = store.join(store.parent(l.path), store.title(l.path).slice(0, 76) + ' (Recovery)')
  const path = store.library.pages.includes(stem) ? uniquePath(stem, store.library.pages) : stem
  // A recovery copy must never be mistaken for the shared page.
  data.doc.id = uuid()
  await store.create(path, data)
  settings().exclude.push(path)
  changed()
  hooks.refresh()
  return path
}
export function folders() {
  return store.library.folders.filter(f => settings().rules.some(r => r.keep && (f === r.root || under(f, r.root))))
}
