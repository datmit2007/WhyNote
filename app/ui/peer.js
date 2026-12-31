import { host as bridge, isIPad, isMac, toast } from './ui.js'
import * as store from './store.js'
import { instantInk } from './instant.js'
import { fits, tooLarge, sendPage, fetchPage, transferBuffer } from './transfer.js'
import { equal } from './sync.js'
import { respond, reconcile, push, media, combine } from './exchange.js'
import { label, chooseName, plan, scopePages, summary, unlink } from './links.js'
import { files, config, changed, retry, fileTask } from './syncFiles.js'

// The two links share a notebook and file lock, never a network queue,
// acknowledgement, pairing key or timer. A missing desktop cannot block its peer.
function createSession(slot) {
  const client = isIPad || (isMac && slot === 1)
  const host = (op, args) => bridge(op, { ...args, slot })
  const {
    settings, byID, snapshot, check, sharePage, receivePage, write, history, checkpoint,
    receiveFolderMove, renameLinked, ensureFolder, folders, backup, initFiles,
  } = files[slot]
  const state = {
    phase: 'idle', last: 0, issues: new Map(), busy: new Set(), remotePaused: false,
  }
  const transfer = transferBuffer()
  let multipart = false, viaService = false
  let invite, name, lastContact = 0, next = 0, running = false, generation = 0
  let serving = false, reconnectAt = 0, useName = false, challenge
  const pending = new Map()
  // One shared preference per pair. A logical clock avoids depending on
  // synchronized system clocks. Resolve simultaneous choices deterministically.
  const modes = ['manual', 'standard', 'stroke', 'instant']
  const fastMode = () => ['stroke', 'instant'].includes(syncSpeed())

  function syncSpeed() {
    const value = settings().speed?.mode
    if (value === 'continuous') return 'stroke'
    return modes.includes(value) ? value : 'standard'
  }
  let wake, queued = false, baseline, lastHello = 0
  function schedule(delay) {
    if (!client) return
    clearTimeout(wake)
    wake = setTimeout(() => { next = 0; maintain() }, delay)
  }
  // A host cannot initiate a TCP call to the tablet. Its request travels
  // on the next control heartbeat. Only that request opens a transfer pass.
  let request, grant
  function syncNow() {
    if (state.requested || syncSpeed() !== 'manual' || paused() || settings().disconnected) return
    if (state.compactInk === false) return toast('Update the other device to use Manual.')
    request = crypto.randomUUID()
    state.requested = true
    signal()
    next = 0
    if (running) queued = true
    else if (client) schedule(0)
  }
  function clearRequest() {
    request = grant = undefined
    state.requested = false
  }
  function setSpeed(mode, hover = settings().speed?.hover === true) {
    if (mode === 'continuous') mode = 'stroke'
    const cfg = settings()
    if (!modes.includes(mode) || (syncSpeed() === mode && hover === !!cfg.speed?.hover)) return
    clearRequest()
    cfg.speed = { mode, ...(hover ? { hover } : {}), clock: (cfg.speed?.clock || 0) + 1, device: cfg.self }
    changed()
    schedule(0)
  }
  function receiveSpeed(remote) {
    if (remote?.mode === 'continuous') remote = { ...remote, mode: 'stroke' }
    const cfg = settings(), local = cfg.speed
    if (!remote || !modes.includes(remote.mode) || !Number.isSafeInteger(remote.clock) ||
        remote.clock < 1 || ![cfg.peer, cfg.self].includes(remote.device)) return
    if (!local || remote.clock > local.clock || (remote.clock === local.clock && remote.device > local.device)) {
      clearRequest()
      cfg.speed = remote
      changed()
    }
  }
  const preview = instantInk({
    hover: () => settings()?.speed?.hover === true,
    compact: () => state.compactInk === true,
    client,
    current() {
      const cfg = settings()
      if (!cfg?.peer || !state.supportsInk || document.hidden || state.phase !== 'online' || cfg.disconnected ||
          paused() || state.selecting || syncSpeed() !== 'instant' || !store.doc) return
      const link = byID(store.doc.id)
      if (link && link.path === store.path && !link.problem && !link.remoteIssue) return link
    },
    async exchange(lane, frame) {
      if (!invite) throw retry
      const text = JSON.stringify(wire('ink', { ...frame, lane }))
      const raw = await host('lanExchange', {
        invite, text, lane, ...(viaService ? { service: true } : useName ? { computer: settings().name } : {}),
      })
      return JSON.parse(raw)
    },
    render(frame) {
      if (client && frame?.type === 'edit') {
        if (running) queued = true
        else schedule(0)
      }
      window.dispatchEvent(new CustomEvent('remoteInk', { detail: { slot, frame } }))
    },
  })
  function signal() { window.dispatchEvent(new Event('wifiState')) }
  function phase(value) {
    if (value === state.phase) return
    const old = state.phase
    state.phase = value
    if (value !== 'online') clearRequest()
    if (value === 'online' && ['offline', 'retrying', 'waiting'].includes(old))
      toast(settings().name + ' connected')
    if ((old === 'online' && value === 'disconnected') || (value === 'offline' && lastContact > 0))
      toast((settings().name || 'Device') + ' disconnected.')
    signal()
  }
  function contact() {
    state.reason = null
    lastContact = Date.now()
    phase('online')
  }
  function wire(op, args = {}) {
    return { op, grant, version: 3, device: settings().self, name, instant: true, compactInk: true, tablet: isIPad, multipart: true, macService: isMac, ...args }
  }
  function checkDevice(message) {
    if (message.version !== 3 || !message.device || typeof message.device !== 'string')
      throw Error('Update WhyNote on both devices.')
    const cfg = settings()
    if (message.device === cfg.self || message.device === config(1 - slot)?.peer)
      throw Error('This device is already paired.')
    if (cfg.peer && cfg.peer !== message.device) throw Error('Forget the previous device before pairing.')
    multipart = message.multipart === true
    if (client && typeof message.macService === 'boolean' && cfg.macService !== message.macService) {
      cfg.macService = message.macService
      store.remember()
    }
    if (message.name && message.name !== cfg.name && !['Mac', 'Windows', 'iPad'].includes(message.name)) {
      cfg.name = String(message.name).slice(0, 64)
      store.remember()
    }
    if (!cfg.peer) {
      cfg.peer = message.device
      cfg.name = String(message.name || 'WhyNote').slice(0, 64)
      cfg.disconnected = false
      changed()
    }
  }
  async function send(op, args = {}) {
    const current = generation
    const text = JSON.stringify(wire(op, args))
    const active = () => current === generation && !paused() && !settings().disconnected
    if (!fits(text)) {
      if (!multipart || (op !== 'put' && op !== 'offer')) throw Error(tooLarge)
      const id = args.page || args.peer?.id, link = byID(id)
      const tag = link?.tag
      const result = await sendPage(text, send, () => active() && link && byID(id) === link && link.tag === tag)
      if (!result) throw retry
      return result
    }
    let raw
    try {
      raw = await host('lanExchange', {
        invite, text, discoverMac: isIPad && op === 'hello' && settings().macService === true,
        ...(viaService ? { service: true } : useName ? { computer: settings().name } : {}),
      })
    } catch {
      if (current !== generation) throw retry
      // Keep using the last working route, including for subsequent writes.
      // Only retry discovery on a read-only handshake, never replay a put.
      if (settings().peer && settings().name) {
        if (viaService) viaService = useName = false
        else if (useName && isIPad && settings().macService !== false) { viaService = true; useName = false }
        else useName = !useName
      }
      throw Object.assign(Error('Cannot reach ' + (settings().name || 'the computer') +
        '. Check that WhyNote is open on the same Wi-Fi and Local Network access is allowed.'), { offline: true })
    }
    if (current !== generation) throw retry
    const result = JSON.parse(raw)
    if (result.error) throw Error(result.error === 'Pair these devices again.' ?
      'Check that both devices use WhyNote 1.3 or later.' : result.error)
    if (result.retry) throw retry
    if (result.disconnected) { phase('disconnected'); throw retry }
    if (op === 'get' && result.transfer) {
      const page = await fetchPage(result, send, active)
      if (!page || !active()) throw retry
      return page
    }
    if (op !== 'bye' && op !== 'pair' && op !== 'hello') contact()
    return result
  }

  function paused() { return settings().paused || state.remotePaused }
  function manifest() {
    const cfg = settings()
    if (cfg.paused || cfg.disconnected) return { paused: cfg.paused, disconnected: cfg.disconnected }
    if (syncSpeed() === 'manual' && !grant) {
      return { speed: cfg.speed, manual: true, request, paused: true }
    }
    // Drop queued names if sharing stopped before reconnection. Walk backward
    // so a sequence of offline renames still reaches the original folder.
    if (cfg.folderMoves.length) {
      const roots = new Set(cfg.peerFolders)
      const keep = new Set()
      for (const move of [...cfg.folderMoves].reverse()) {
        const path = move.to
        if (roots.has(move.from) || roots.has(path) ||
            cfg.links.some(l => l.keep && l.path.startsWith(path + '/')) ||
            cfg.rules.some(r => r.keep && (!r.root || r.root === path || path.startsWith(r.root + '/')))) {
          keep.add(move.id)
          roots.add(move.from)
        }
      }
      if (keep.size !== cfg.folderMoves.length) {
        cfg.folderMoves = cfg.folderMoves.filter(m => keep.has(m.id))
        changed()
      }
    }
    return {
      notebook: cfg.rules.some(r => !r.root && r.keep),
      speed: state.supportsInk === false && syncSpeed() === 'instant'
        ? { ...cfg.speed, mode: 'stroke' } : cfg.speed,
      grant, deletions: cfg.deletions,
      links: summary(cfg), removed: cfg.removed, folders: folders(),
      moves: cfg.folderMoves, receipts: cfg.receipts,
      // A name collision can block an incoming page before it has a link.
      problems: [...state.issues.keys()],
    }
  }
  async function readManifest(message) {
    const cfg = settings()
    state.supportsInk = message.instant === true
    state.tablet = message.tablet === true
    state.compactInk = message.compactInk === true
    state.remotePaused = !!message.paused && !message.manual
    if (!paused()) receiveSpeed(message.speed)
    if (!client) grant = syncSpeed() === 'manual' && typeof message.grant === 'string' ? message.grant : undefined
    if (paused() || message.manual || (syncSpeed() === 'manual' && !grant) || !Array.isArray(message.links)) {
      signal()
      return false
    }
    await files[slot].receiveDeletes(message)
    const notebook = message.notebook === true || (message.notebook === undefined &&
      message.links.some(l => l.keep && l.scope?.kind === 'notebook'))
    if (notebook !== cfg.incomingNotebook) {
      cfg.incomingNotebook = notebook
      if (!notebook) cfg.future = []
      changed()
    }
    const removed = new Set(message.removed)
    for (const l of [...cfg.links]) if (removed.has(l.key)) {
      unlink(cfg, l)
      pending.delete(l.id)
      changed()
    }
    for (const [id, issue] of state.issues)
      if (removed.has(issue.peer.key)) state.issues.delete(id)
    const problems = new Set(message.problems)
    for (const l of cfg.links) l.remoteIssue = problems.has(l.id)
    const index = new Map(cfg.links.map(l => [l.id, l]))
    const stopped = new Set(cfg.removed)
    for (const peer of message.links) {
      const l = index.get(peer.id)
      if (!l || stopped.has(peer.key)) continue
      // A third device may have resolved the competing versions. Recheck
      // once against the new revisions instead of leaving a stale warning.
      if (l.problemAt && (l.problemAt.local !== l.tag || l.problemAt.remote !== peer.tag)) {
        delete l.problemAt
        delete l.problem
        state.issues.delete(l.id)
        pending.delete(l.id)
        l.synced = null
        changed()
      }
      l.remoteIssue ||= peer.problem
      if (JSON.stringify(l.remoteScope) !== JSON.stringify(peer.scope)) {
        l.remoteScope = peer.scope
        store.remember()
      }
      if (!client && peer.dirty) l.synced = null
      if (!client && peer.ack === l.tag && !peer.dirty && l.synced !== l.tag) {
        l.synced = l.tag
        l.last = state.last = Date.now()
      }
    }
    signal()
    return true
  }
  async function fillFolders(message) {
    const cfg = settings()
    // Reconfirm the scope before offering creations queued during an outage.
    if (cfg.incomingNotebook && cfg.returnNew !== false) {
      const pages = cfg.future.filter(e => !e.folder).slice(0, grant ? undefined : 5)
      for (const entry of pages) {
        if (paused() || cfg.disconnected || !cfg.future.includes(entry)) break
        if (store.library.pages.includes(entry.path) && !cfg.exclude.includes(entry.path)) {
          try { await fileTask(() => sharePage(entry.path, true, entry.id)) }
          catch (error) {
            if (error !== retry && !entry.failed) {
              entry.failed = true
              toast('Could not share ' + store.title(entry.path) + '. ' + error.message)
            }
            cfg.future = cfg.future.filter(e => e !== entry).concat(entry)
            continue
          }
        }
        cfg.future = cfg.future.filter(e => e !== entry)
        changed()
      }
    }
    const list = message.folders || []
    const outstanding = cfg.folderMoves.filter(m => !message.receipts?.includes(m.id))
    if (outstanding.length !== cfg.folderMoves.length) {
      cfg.folderMoves = outstanding
      changed()
    }
    const moves = (message.moves || []).filter(m => !cfg.receipts.includes(m.id))
    // Until the other side confirms a rename it may still list the old root.
    const stale = f => outstanding.some(m => f === m.from || f.startsWith(m.from + '/'))
    const missing = () => list.filter(f => !stale(f) && !cfg.hiddenFolders.includes(f) && !store.library.folders.includes(f))
    if (moves.length || missing().length) {
      await fileTask(async () => {
        for (const move of moves) {
          await receiveFolderMove(move, message.links)
          cfg.receipts.push(move.id)
          changed()
        }
        for (const f of missing().slice(0, grant ? undefined : 20)) await ensureFolder(f)
        window.dispatchEvent(new Event('foldersUpdated'))
      })
    }
    const receipts = cfg.receipts.filter(id => message.moves?.some(m => m.id === id))
    if (receipts.length !== cfg.receipts.length || !equal(cfg.peerFolders, list)) {
      cfg.receipts = receipts
      cfg.peerFolders = list
      changed()
    }
  }
  function problem(peer, error) {
    if (error === retry) return
    if (error.offline) throw error
    const l = byID(peer.id)
    if (l) {
      l.problem = error.message
      if (client && /^Conflicting changes/.test(error.message))
        l.problemAt = { local: l.tag, remote: peer.tag }
    }
    state.issues.set(peer.id, { peer, message: error.message })
    changed()
  }
  function skip(selection) {
    const cfg = settings()
    for (const peer of Array.isArray(selection) ? selection : [selection]) {
      const l = byID(peer.id)
      if (l) unlink(cfg, l)
      if (!cfg.removed.includes(peer.key)) cfg.removed.push(peer.key)
      pending.delete(peer.id)
      state.issues.delete(peer.id)
    }
    next = 0
    changed()
  }
  const duplicates = new Set()
  async function resolve(peer, action) {
    if (action === 'both') duplicates.add(peer.key)
    const l = byID(peer.id)
    if (l) {
      if (action === 'local' || action === 'other') {
        const tag = l.tag
        const path = await fileTask(() => backup(l))
        toast('Recovery copy saved as ' + store.title(path))
        // Windows is authoritative only when explicitly chosen by the user.
        l.winner = (action === 'local') === client ? 'pad' : 'pc'
        l.backedUp = tag
      }
      delete l.problem
      delete l.problemAt
      l.synced = null
      l.ack = null
      pending.delete(l.id)
    }
    state.issues.delete(peer.id)
    changed()
    now()
  }

  // Windows handles only explicitly linked IDs. No remote filesystem operations
  // accept an arbitrary local path or a request to delete a notebook.
  async function serve(message) {
    const cfg = settings()
    if (cfg.disconnected) return { disconnected: true }
    if (state.selecting) throw retry
    if (message.op === 'pair') {
      if (state.phase !== 'pairing' && !cfg.peer) throw Error('Open pairing on the computer.')
      if (message.paired === cfg.self) throw Error('This device is already paired.')
      checkDevice(message)
      await store.syncPrefs()
      contact()
      return wire('paired')
    }
    if (message.version !== 3) throw Error('Update all devices to WhyNote 1.3 or later.')
    if (!cfg.peer || cfg.peer !== message.device)
      throw Error('Pair these devices again.')
    if (message.op === 'ink') return preview.answer(message)
    if (message.op === 'bye') {
      phase('disconnected')
      return { ok: true }
    }
    // New clients echo a fresh challenge after either end restarts. Receiving
    // a request alone does not prove the tablet received our reply.
    if (message.op === 'hello' && message.verify && (message.opening || state.phase !== 'online' || challenge)) {
      if (!challenge || message.echo !== challenge) {
        challenge = crypto.randomUUID()
        if (state.phase === 'online') phase('retrying')
        return wire('hello', { challenge })
      }
      challenge = null
    }
    if (message.op === 'hello') {
      if (grant && message.completed === grant) {
        if (message.completed === request) {
          clearRequest()
          if (message.incomplete) toast('Some changes are pending. Try Sync again when both pages are idle.')
        }
        for (const entry of message.confirmed || []) {
          const l = byID(entry.id)
          if (l && l.key === entry.key && entry.ack === l.tag) {
            l.synced = l.tag
            l.last = state.last = Date.now()
          }
        }
      }
      if (await readManifest(message)) await fillFolders(message)
      const response = wire('hello', manifest())
      contact()
      return response
    }
    contact()
    if (paused() || serving || (syncSpeed() === 'manual' && (!grant || grant !== message.grant))) throw retry
    if (['readPiece','piece','complete'].includes(message.op)) {
      const part = transfer.take(message, byID)
      if (!part) throw retry
      if (message.op !== 'complete') return part
      if (!['offer','put'].includes(part.op) || part.device !== cfg.peer || part.version !== 3) throw retry
      message = part
    }
    serving = true
    const m = message.peer
    try {
      if (message.op === 'backup') {
        const l = byID(message.page)
        if (!l || l.key !== message.key || l.tag !== message.tag) throw retry
        await fileTask(() => backup(l))
        return { ok: true }
      }
      if (message.op === 'offer') {
        if (byID(m.id) || cfg.removed.includes(m.key) || state.issues.has(m.id)) throw retry
        try {
          const existed = store.library.pages.length
          const l = await fileTask(() => receivePage(m, message.data, duplicates.has(m.key)))
          return { tag: l.tag, created: store.library.pages.length > existed }
        } catch (e) { problem(m, e); throw retry }
      }
      const l = byID(message.page)
      if (!l || l.problem || !message.key || cfg.removed.includes(message.key)) throw retry
      if (l.key !== message.key) {
        // Simultaneous independent shares of one UUID use the same link key.
        if (message.key !== [l.key, message.key].sort()[0]) throw retry
        l.key = message.key
        changed()
      }
      return await fileTask(async () => {
        if (message.op === 'rename') {
          check(l, message.tag)
          await renameLinked(l, message.path)
          return { tag: l.tag }
        }
        const current = await snapshot(l)
        const result = respond(current, message)
        if (message.op !== 'put' || result.retry) return result
        const tag = await write(l, result, current.tag, current.doc)
        return { tag }
      })
    } finally { serving = false }
  }
  async function desktopReply(text) {
    try {
      const request = JSON.parse(text)
      const response = await serve(request)
      const data = JSON.stringify(response)
      if (fits(data)) return data
      if (request.op !== 'get' || !request.multipart) return JSON.stringify({ error: tooLarge })
      return JSON.stringify(transfer.offer(data, request.page, request.key, response.tag))
    }
    catch (e) { return JSON.stringify(e === retry ? { retry: true } : { error: e.message }) }
  }
  if (!client) {
    if (!slot) window.whyNoteDesktopRequest = desktopReply
    window.chrome?.webview?.addEventListener('message', async ({ data }) => {
      if (data.event !== 'lan' || (data.slot || 0) !== slot) return
      await host('lanReply', { request: data.request, text: await desktopReply(data.text) })
    })
  }

  // Persist the accepted version even during a new Pencil stroke. Only an
  // incoming edit needs the editor idle. Never replay an upload over new ink.
  async function accept(l) {
    const { common, sent, files, tag, local, name } = pending.get(l.id)
    let synced = local
    if (!equal(common, sent)) {
      await fileTask(async () => {
        const current = await snapshot(l)
        const next = local === current.tag ? common : reconcile(sent, common, current.doc)
        const stored = equal(next, current.doc) ? current.tag :
          await write(l, { doc: structuredClone(next), assets: combine(files, current.assets) }, current.tag)
        synced = equal(common, next) ? stored : null
      })
    }
    if (byID(l.id) !== l) return
    await checkpoint(l, common, name)
    if (byID(l.id) !== l) return
    pending.delete(l.id)
    if (store.path === l.path) baseline = { id: l.id, key: l.key, common, name, tag }
    l.ack = tag
    l.synced = synced
    l.last = state.last = Date.now()
    delete l.winner
    delete l.backedUp
    changed()
  }

  async function syncPage(l, peer) {
    if (l && pending.has(l.id)) return accept(l)
    if (!peer) {
      const data = await fileTask(() => snapshot(l))
      const offer = summary({ links: [l], rules: settings().rules })[0]
      // The PC may receive this page while a later stroke is in progress.
      const files = media(data.doc, data.assets)
      const ack = await send('offer', { peer: offer, data: { doc: data.doc, assets: files } })
      // A relink can point to an existing PC copy edited independently since
      // disconnect. Keep its old common base until the next three-way merge.
      if (!ack.created || byID(l.id) !== l) return
      pending.set(l.id, { common: data.doc, sent: data.doc, files, tag: ack.tag, local: data.tag, name: offer.name })
      return accept(l)
    }
    if (!l) {
      const data = await send('get', { page: peer.id, key: peer.key })
      if (settings().removed.includes(peer.key) || paused()) return
      const count = store.library.pages.length
      const received = await fileTask(() => receivePage(peer, data, duplicates.has(peer.key)))
      if (grant && store.library.pages.length > count) {
        received.ack = peer.tag
        received.synced = received.tag
        received.last = state.last = Date.now()
        changed()
      }
      return
    }
    if (l.key !== peer.key) {
      l.key = [l.key, peer.key].sort()[0]
      changed()
    }
    const args = { page: l.id, key: l.key }
    const info = await history(l.id)
    const current = await fileTask(() => snapshot(l))
    const pc = await send('get', { ...args, known: Object.keys(current.assets) })
    if (pc.tag !== peer.tag || l.tag !== current.tag || paused() || byID(l.id) !== l) throw retry
    const files = combine(current.assets, pc.assets)
    store.validate({ doc: pc.doc, assets: files })
    if (pc.doc.id !== l.id) throw Error('Page identity changed.')
    let tag = pc.tag
    const sent = current.doc
    const base = info?.base
    if (l.winner === 'pc' && current.tag !== l.backedUp)
      throw Error('Conflicting changes. The local copy changed after recovery. Choose again.')
    const common = reconcile(base, pc.doc, sent, l.winner, settings().self)
    store.validate({ doc: common, assets: files })
    const name = l.winner === 'pad' ? current.name : l.winner === 'pc' ? pc.name :
      chooseName(info?.name || pc.name, pc.name, current.name)
    if (name !== current.name) await fileTask(() => renameLinked(l, name))
    if (name !== pc.name) {
      const result = await send('rename', { ...args, tag, path: name })
      tag = result.tag
    }
    if (l.winner === 'pad') await send('backup', { ...args, tag })
    const update = push(pc.doc, common, files, tag)
    if (update) {
      const ack = await send('put', { ...update, key: l.key })
      tag = ack.tag
    }
    if (byID(l.id) !== l) return
    pending.set(l.id, { common, sent, files, tag, local: current.tag, name })
    return accept(l)
  }

  // Acknowledged, unchanged desktop revision: send only the delta. The host
  // checks the revision again under its file lock. A stale tag, lost response
  // or renamed page always falls back to a full two-way reconciliation.
  async function uploadActive() {
    const cfg = settings()
    if (baseline?.id !== store.doc?.id && store.doc) {
      const active = byID(store.doc.id)
      if (active?.ack && active.synced !== active.tag && !pending.has(active.id)) {
        const info = await history(active.id)
        if (info?.base && info.name === label(active))
          baseline = { id: active.id, key: active.key, common: info.base, name: info.name, tag: active.ack }
      }
    }
    const base = baseline
    if (!base || paused() || cfg.disconnected || state.selecting || store.error) return false
    const l = byID(base.id)
    if (!l || l.key !== base.key || l.path !== store.path || store.doc?.id !== base.id ||
        l.tag === l.synced || l.ack !== base.tag || label(l) !== base.name || pending.has(l.id) ||
        l.problem || l.remoteIssue || l.winner || state.issues.has(l.id)) return false
    const local = l.tag, key = l.key
    // The active pointer's unfinished path lives outside doc.items.
    const sent = structuredClone(store.doc)
    const update = push(base.common, sent, store.assets, base.tag)
    if (!update) return false
    state.busy.add(l.id)
    try {
      const ack = await send('put', { ...update, key })
      if (!ack.tag || byID(l.id) !== l || l.key !== key) return false
      // A checkpoint must never get ahead of the local recovery file.
      if (store.path === l.path) await store.flush()
      if (byID(l.id) !== l || l.key !== key) return false
      pending.set(l.id, { common: sent, sent, files: {}, tag: ack.tag, local, name: base.name })
      await accept(l)
      return true
    } catch (e) {
      if (e.offline) throw e
      baseline = null
      return false
    } finally { state.busy.delete(l.id); signal() }
  }

  async function round() {
    const cfg = settings()
    if (fastMode() && state.phase === 'online' && Date.now() - lastHello < 1000 &&
        await uploadActive()) return
    const hello = () => send('hello', { ...manifest(), verify: true, opening: state.phase !== 'online' })
    let remote
    // A paired Mac may have both a new IP and a different .local name.
    // Exhaust the distinct routes in this pass, before the offline backoff.
    const attempts = !cfg.name ? 1 : isIPad && cfg.macService !== false ? 3 : 2
    for (let attempt = 1; ; attempt++) {
      try {
        remote = await hello()
        break
      } catch (e) {
        if (!e.offline || cfg.disconnected || attempt >= attempts) throw e
      }
    }
    checkDevice(remote)
    if (remote.challenge) {
      remote = await send('hello', { ...manifest(), verify: true, echo: remote.challenge })
      checkDevice(remote)
      if (remote.challenge) throw retry
    }
    const route = viaService ? 'service' : useName ? 'name' : 'address'
    if (cfg.route !== route) { cfg.route = route; store.remember() }
    lastHello = Date.now()
    contact()
    let ready = await readManifest(remote)
    if (paused() || state.selecting) return
    if (syncSpeed() === 'manual') {
      if (!remote.manual) { clearRequest(); signal(); return }
      grant = remote.request || request
      if (!grant) return
      remote = await hello()
      checkDevice(remote)
      ready = await readManifest(remote)
      if (remote.grant !== grant) return
    }
    if (!ready) return
    await fillFolders(remote)
    const removed = new Set(cfg.removed)
    const offered = remote.links.filter(o => !removed.has(o.key))
    const tasks = plan(cfg.links, offered, store.path)
      .filter(({ link, peer }) => !link?.remoteIssue && !state.issues.has((link || peer).id))
    const manual = grant
    let incomplete = false
    for (const { link, peer } of manual ? tasks : tasks.slice(0, 6)) {
      if (paused() || cfg.disconnected || state.selecting || (!manual && currentAge() > 4500)) return
      const id = (link || peer).id
      if (state.issues.has(id)) continue
      state.busy.add(id)
      try {
        if (fastMode() && link?.path === store.path && peer && peer.tag === link.ack &&
            peer.name === label(link) && peer.key === link.key && await uploadActive()) continue
        await syncPage(link, peer)
      }
      catch (e) { incomplete = true; problem(peer || link, e) }
      finally { state.busy.delete(id); signal() }
    }
    if (manual && grant === manual) {
      const confirmed = summary(cfg).filter(l => !l.dirty).map(({ id, key, ack }) => ({ id, key, ack }))
      clearRequest()
      await send('hello', { ...manifest(), completed: manual, confirmed, incomplete })
      if (incomplete) toast('Some changes are pending. Try Sync again when both pages are idle.')
      signal()
    }
  }

  function currentAge() { return Date.now() - lastContact }
  function now() {
    next = 0
    for (const l of settings().links) l.synced = null
    signal()
  }
  const failedReads = new Map()
  async function maintain() {
    const cfg = settings()
    if (!cfg.peer || cfg.disconnected || state.selecting || (document.hidden && isIPad)) return
    if (state.phase === 'online' && currentAge() > 5200) phase('retrying')
    if (state.phase === 'retrying' && Date.now() - reconnectAt > 9500 && currentAge() > 9500)
      phase('offline')
    if (running || Date.now() < next) return
    running = true
    queued = false
    clearTimeout(wake)
    const version = generation
    try {
      if (!paused()) {
        const paths = scopePages(cfg, store.library.pages).filter(path => !(failedReads.get(path) > Date.now()))
        for (const path of paths.slice(0, syncSpeed() === 'manual' ? undefined : 5)) {
          const rule = cfg.rules.find(r => !r.root || path.startsWith(r.root + '/'))
          if (!rule || cfg.disconnected || paused() || version !== generation) break
          try {
            await fileTask(() => sharePage(path, rule.keep))
            failedReads.delete(path)
          }
          catch (e) {
            // Keep the heartbeat and other pages moving while one file is busy.
            if (e === retry) continue
            // A transient read failure is not an explicit unshare.
            if (!failedReads.has(path)) toast('Could not share ' + store.title(path) + '. ' + e.message)
            failedReads.set(path, Date.now() + 10000)
          }
        }
      }
      if (client) {
        if (!invite) invite = await host('lanRemember')
        if (!invite) throw Error('Pair this device again.')
        await round()
        preview.refresh()
      } else if (state.phase !== 'online') {
        invite = await host('lanStart', { restore: true })
      }
    } catch (e) {
      if (e !== retry && version === generation) {
        if (state.phase === 'online' && currentAge() > 2500) phase('retrying')
        if (!e.offline && state.reason !== e.message) toast(e.message)
        state.reason = e.message
      }
    } finally {
      if (client) grant = undefined
      if (request && (paused() || cfg.disconnected || state.phase !== 'online')) { clearRequest(); signal() }
      running = false
      const online = state.phase === 'online'
      const fast = online && client && !paused() && !cfg.disconnected && cfg.links.length &&
        fastMode() && !state.reason && version === generation
      const delay = syncSpeed() === 'manual' && online ? (queued || request ? 0 : 2800) : !fast ? (online ? 1050 : 2400) : queued ? 0 : 180
      next = Date.now() + delay
      if (queued && !online && !cfg.disconnected) next = 0
      if (fast) schedule(delay)
    }
  }
  function reconnect() {
    settings().disconnected = false
    reconnectAt = Date.now()
    next = 0
    if (client && !running) invite = null
    if (running) queued = true
    phase('retrying')
    changed()
    maintain()
  }
  async function pair(code = '') {
    if (settings().peer) throw Error('Forget the previous device before pairing.')
    name = await host('lanName')
    settings().disconnected = false
    phase('pairing')
    if (!client) {
      invite = await host('lanStart', code ? { reverse: code } : {})
      return invite
    }
    useName = viaService = false
    invite = code
    const reply = await send('pair', { paired: config(1 - slot)?.peer })
    if (reply.device === config(1 - slot)?.peer || reply.device === settings().self)
      throw Error('This device is already paired.')
    await host('lanRemember', { invite })
    checkDevice(reply)
    await store.syncPrefs()
    contact()
    changed()
    next = 0
  }
  async function cancelPair() {
    if (isIPad) await host('lanCancel')
    if (!settings().peer) {
      generation++
      phase('idle')
      if (!client) await host('lanForget')
    }
  }
  async function disconnect(forget = false) {
    const cfg = settings()
    clearRequest()
    cfg.disconnected = true
    state.supportsInk = undefined
    transfer.clear()
    generation++
    if (client && invite) send('bye').catch(() => {})
    phase('disconnected')
    changed()
    if (forget) {
      if (client) await host('lanRemember', { invite: '' })
      else await host('lanForget')
      invite = null
      state.remotePaused = false
      state.issues.clear()
      delete cfg.speed
      delete cfg.route
      delete cfg.macService
      multipart = viaService = useName = false
      baseline = null
      duplicates.clear()
      pending.clear()
      Object.assign(cfg, { deletions: [], future: [], incomingNotebook: false, returnNew: true, peer: null, disconnected: false, name: '', paused: false, links: [], rules: [], removed: [], exclude: [], folderMoves: [], receipts: [], peerFolders: [], hiddenFolders: [] })
      phase('idle')
    }
    await store.syncPrefs()
  }
  function setup(options) {
    initFiles(options)
    const cfg = settings()
    window.addEventListener('stopPage', ({ detail: { path, to } }) => {
      const link = files[slot].byPath(path)
      if (link) skip(link)
      cfg.future = cfg.future.filter(e => e.folder || e.path !== path)
      if (!cfg.exclude.includes(to)) cfg.exclude.push(to)
      changed()
    })
    window.addEventListener('notebookTrash', ({ detail }) => {
      if (detail.folder) return
      for (const [id, issue] of state.issues)
        if (!byID(id) && cfg.removed.includes(issue.peer.key)) state.issues.delete(id)
      for (const id of pending.keys()) if (!byID(id)) pending.delete(id)
    })
    if (client) window.addEventListener('notebookEdit', () => {
      if (!fastMode() || state.phase !== 'online' || cfg.disconnected ||
          paused() || !cfg.links.some(l => l.path === store.path)) return
      // Serialize in-flight sends. The trailing pass includes all newer edits.
      if (running) queued = true
      else schedule(0)
    })
    name = isIPad ? 'iPad' : isMac ? 'Mac' : 'Windows'
    if (!slot) window.addEventListener('foldersUpdated', options.refresh)
    for (const l of [...cfg.links]) {
      if (!store.library.pages.includes(l.path)) unlink(cfg, l)
      else if (l.problem === 'Update exceeds the 16 MB transfer limit.' || l.problem === 'Page too large' || l.problem === tooLarge)
        delete l.problem // Renegotiate multipart support after upgrading either device.
      else if (l.problem) state.issues.set(l.id, { peer: l, message: l.problem })
    }
    if (cfg.peer) {
      viaService = cfg.route === 'service'
      useName = cfg.route === 'name'
      host('lanName').then(value => { name = value }).catch(() => {})
      if (cfg.auto !== false && !cfg.disconnected) reconnect()
      else { cfg.disconnected = true; phase('disconnected') }
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) resume()
    })
    function resume() {
      if (!cfg.peer || cfg.disconnected) return
      next = lastHello = 0
      // A suspended tablet couldn't poll. Give it one fresh handshake
      // before reporting the computer offline.
      if (isIPad && currentAge() > 5200) {
        reconnectAt = Date.now()
        phase('retrying')
      }
      if (running) queued = true
      maintain()
    }
    window.addEventListener('online', resume)
    setInterval(maintain, 500)
  }

  return { slot, client, files: files[slot], setup, state, syncSpeed, setSpeed, syncNow, paused, skip, resolve, now, reconnect, pair, cancelPair, disconnect }
}

export const sessions = [createSession(0), createSession(1)]
export const { state, syncSpeed, setSpeed, syncNow, paused, skip, resolve, now, reconnect, pair, cancelPair, disconnect } = sessions[0]
export function setup(options) {
  for (const session of sessions) session.setup(options)
}
