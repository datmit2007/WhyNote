import { host, $, isIPad, isMac, toast } from './ui.js'
import * as store from './store.js'
import { busy, redrawRemote } from './drawing.js'
import { label, safePath, samePath, uniquePath, moveLinks, mapped, under, unlink } from './links.js'
import { incomingSteps, receivedStrokes, rememberStrokes } from './remoteUndo.js'
import { combine } from './exchange.js'

export const retry = new Error('Editor busy')
export const config = slot => slot ? store.prefs.wifi?.other : store.prefs.wifi
export const devices = () => [config(0), config(1)].filter(Boolean)
const uuid = () => crypto.randomUUID()
let hooks, pending
export function changed() {
  store.remember()
  window.dispatchEvent(new Event('wifiState'))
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

function createFiles(slot) {
  const client = isIPad || (isMac && slot === 1)
  const settings = () => config(slot)
  const byID = id => settings().links.find(l => l.id === id)
  const byPath = path => settings().links.find(l => l.path === path)
  function initFiles(options) {
    hooks = options
    store.prefs.wifi ||= {
      self: uuid(), links: [], removed: [], exclude: [], rules: [], auto: true, keep: true,
    }
    const primary = store.prefs.wifi
    if (slot) primary.other ||= {
      self: primary.self, links: [], removed: [], exclude: [], rules: [], auto: true, keep: true,
    }
    const cfg = settings()
    // Track only previously shared UUIDs. A rename after unlinking must not
    // create a second copy when the page is offered by a different device.
    primary.known ||= {}
    for (const l of cfg.links) primary.known['p:' + l.id] = l.path
    cfg.deletions ||= []
    cfg.folderMoves ||= []
    cfg.receipts ||= []
    cfg.peerFolders ||= []
    cfg.hiddenFolders ||= []
    cfg.future ||= []
    // Only local creations are eligible for the return direction. Never
    // enumerate existing private pages, incoming copies or recovery files.
    cfg.incomingNotebook ??= cfg.links.some(l => l.keep && l.remoteScope?.kind === 'notebook')
    window.addEventListener('notebookCreated', ({ detail }) => {
      if (detail.folder) cfg.hiddenFolders = cfg.hiddenFolders.filter(f => f !== detail.path)
      if (!detail.folder) cfg.exclude = cfg.exclude.filter(path => path !== detail.path)
      if (!cfg.peer) return
      if (cfg.incomingNotebook && cfg.returnNew !== false && !cfg.rules.some(r => !r.root))
        cfg.future.push({ ...detail })
      changed()
    })
    // A tag is valid for a running editor, never assume a page was unchanged
    // after a restart or an external change while the editor was closed.
    for (const l of cfg.links) {
      l.tag = uuid()
      // Reconcile once on startup before permitting an incremental upload.
      // The last checkpoint and the settings file are separate atomic writes.
      l.ack = l.synced = null
    }
    window.addEventListener('notebookEdit', () => {
      const l = byPath(store.path)
      if (!l) return
      l.tag = uuid()
      changed()
    })
    window.addEventListener('notebookMove', ({ detail }) => {
      const { from, to, folder, remote } = detail
      if (folder && !detail.privateMove && remote !== slot + 1 && cfg.peer) {
        const shared = cfg.links.some(l => l.keep && under(l.path, from)) ||
          cfg.rules.some(r => r.keep && (r.root === from || under(from, r.root))) ||
          cfg.peerFolders.includes(from)
        if (shared) cfg.folderMoves.push({ id: uuid(), from, to })
      }
      if (!slot) for (const [key, path] of Object.entries(primary.known))
        primary.known[key] = mapped(path, from, to, folder)
      for (const entry of cfg.future) {
        if (entry.folder && folder && entry.path === from) entry.path = to
        else entry.path = mapped(entry.path, from, to, folder)
      }
      if (folder) cfg.hiddenFolders = cfg.hiddenFolders.map(f => mapped(f, from, to, true))
      moveLinks(cfg, from, to, folder)
      changed()
    })
    window.addEventListener('notebookTrash', ({ detail: { path, folder, propagate } }) => {
      cfg.future = cfg.future.filter(e => e.path !== path || !!e.folder !== folder)
      if (folder) {
        cfg.rules = cfg.rules.filter(r => r.root !== path)
        if (cfg.peer && (cfg.incomingNotebook || cfg.peerFolders.includes(path)) && !cfg.hiddenFolders.includes(path))
          cfg.hiddenFolders.push(path)
      } else {
        if (!slot) for (const [key, known] of Object.entries(primary.known))
          if (known === path) delete primary.known[key]
        const l = byPath(path)
        if (l && propagate) cfg.deletions.push({ id: l.id, key: l.key })
        if (l) unlink(cfg, l)
      }
      changed()
    })
  }
  // A deletion is valid only for this exact pairing, page and share.
  // The peer never supplies a filesystem path. Native trash checks the UUID again.
  async function receiveDeletes(message) {
    if (!Array.isArray(message.deletions)) return
    const cfg = settings()
    const removed = new Set(message.removed)
    for (const entry of message.deletions) {
      const link = byID(entry?.id)
      if (!link || entry.key !== link.key || !removed.has(link.key)) continue
      const path = link.path
      await fileTask(async () => {
        check(link)
        if (store.path === path) await store.flush()
        check(link)
        await host('trash', { path, folder: false, permanent: true, expectedID: link.id })
        window.dispatchEvent(new CustomEvent('notebookTrash', {
          detail: { path, folder: false, propagate: true },
        }))
        await store.scan()
      })
      await hooks.afterDelete?.(path, true)
      await store.syncPrefs()
      toast('Deleted on ' + cfg.name + ' · ' + store.title(path))
    }
    // Retain offline requests until the receiver confirms the same unlink.
    const remaining = cfg.deletions.filter(item => !removed.has(item.key))
    if (remaining.length !== cfg.deletions.length) {
      cfg.deletions = remaining
      changed()
    }
  }
  function check(link, tag) {
    if (byID(link.id) !== link || (tag && tag !== link.tag) || writing(link.path)) throw retry
  }
  async function snapshot(l) {
    const tag = l.tag
    check(l)
    const data = await read(l.path)
    check(l, tag)
    if (data.doc.id !== l.id) throw Error('A different page now occupies this location.')
    return { ...data, tag, name: label(l) }
  }
  async function write(l, data, expected, previous) {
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
    // A background page has no editor to emit notebookEdit.
    for (const cfg of devices()) {
      const linked = cfg.links.find(other => other.id === l.id && other.path === l.path)
      if (linked) linked.tag = uuid()
    }
    changed()
    return l.tag
  }
  function linkPage(id, path, keep, key = uuid()) {
    if (!id || byID(id) || byPath(path)) throw Error('This page is already linked.')
    const state = settings()
    state.exclude = state.exclude.filter(p => p !== path)
    const link = { id, path, keep, key, tag: uuid() }
    config(0).known['p:' + id] = path
    state.links.push(link)
    changed()
    return link
  }
  async function sharePage(path, keep, expectedID) {
    if (byPath(path)) return byPath(path)
    if (store.path === path) store.dirty()
    const { doc } = await read(path, true)
    if (expectedID && expectedID !== doc.id) throw Error('Page identity changed.')
    const l = linkPage(doc.id, path, keep)
    l.origin = true
    return l
  }
  async function ensureFolder(path) {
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
  async function receiveFolderMove({ from, to }, remoteLinks) {
    safePath(from)
    safePath(to)
    const cfg = settings()
    if (under(to, from) || !store.library.folders.includes(from) ||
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
    await ensureFolder(store.parent(to))
    try {
      await host('move', { path: from, to, folder: true })
    } catch {
      toast('Could not rename ' + from + '. Syncing linked pages separately.')
      return
    }
    store.relocate(from, to, true, slot + 1)
    await store.scan()
    hooks.refresh()
  }
  async function renameLinked(l, name) {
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
  // Keep the legacy primary checkpoint. A second link must have its own base.
  const historyKey = id => slot ? 'second:' + settings().peer + ':' + id : id
  async function checkpoint(l, base, name) {
    const text = JSON.stringify({ base, path: l.path, name, device: settings().peer })
    await host('lanCheckpoint', { page: historyKey(l.id), text })
  }
  async function history(id) {
    if (!client) return null
    const saved = await host('lanCheckpoint', { page: historyKey(id) })
    if (!saved) return null
    const info = JSON.parse(saved)
    if (info.device && info.device !== settings().peer) return null
    if (info.base.id !== id) throw Error('Invalid link history.')
    return info
  }
  async function receivePage(peer, data, keepBoth) {
    if (typeof peer.id !== 'string' || !peer.id || peer.id !== data.doc?.id ||
        typeof peer.key !== 'string' || !peer.key) throw Error('Invalid invitation.')
    data.assets = combine({}, data.assets)
    store.validate(data)
    const name = safePath(peer.name)
    // Another connection may have delivered this UUID under a different
    // folder or alias. Reuse the physical file only after checking its ID.
    const known = config(0).known['p:' + peer.id]
    const old = await history(peer.id)
    if (known && (!old || old.path !== known) && store.library.pages.includes(known) &&
        (await read(known)).doc.id === peer.id) {
      const linked = linkPage(peer.id, known, peer.keep, peer.key)
      if (!old && label(linked) !== name) linked.alias = name
      return linked
    }
    let path = name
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
    await store.create(path, data, false)
    const l = linkPage(peer.id, path, peer.keep, peer.key)
    if (path !== name) l.alias = name
    if (client) await checkpoint(l, data.doc, name)
    hooks.refresh()
    toast('Received ' + store.title(path), 'Open', () => hooks.open(path))
    return l
  }
  async function backup(l) {
    const data = await snapshot(l)
    const stem = store.join(store.parent(l.path), store.title(l.path).slice(0, 76) + ' (Recovery)')
    const path = store.library.pages.includes(stem) ? uniquePath(stem, store.library.pages) : stem
    // A recovery copy must never be mistaken for the shared page.
    data.doc.id = uuid()
    await store.create(path, data, false)
    for (const cfg of devices()) if (!cfg.exclude.includes(path)) cfg.exclude.push(path)
    changed()
    hooks.refresh()
    return path
  }
  function folders() {
    const cfg = settings()
    const added = new Set(cfg.future.filter(entry => entry.folder).map(entry => entry.path))
    return store.library.folders.filter(f => added.has(f) ||
      cfg.rules.some(r => r.keep && (f === r.root || under(f, r.root))))
  }

  return { settings, byID, byPath, initFiles, receiveDeletes, check, snapshot, write, linkPage, sharePage, ensureFolder, receiveFolderMove, renameLinked, checkpoint, history, receivePage, backup, folders }
}

export const files = [createFiles(0), createFiles(1)]
export const { settings, byID, byPath, initFiles, check, snapshot, write, linkPage, sharePage, ensureFolder, receiveFolderMove, renameLinked, checkpoint, history, receivePage, backup, folders } = files[0]
