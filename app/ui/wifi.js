import { $, el, modal, toast, isIPad, isMac, host, button, icon, popup, hide } from './ui.js'
import * as store from './store.js'
import { changed, fileTask } from './syncFiles.js'
import { under, sharedScope } from './links.js'
import { particles, dragSpeed } from './speed.js'
import { discharge } from './lightning.js'
import { priorities, labels, symbols, activeScope, scopeName, status, deviceStatus, presence } from './syncStatus.js'
import { sessions, setup } from './peer.js'

let session = sessions[0]
const paired = () => sessions.filter(s => s.files.settings()?.peer)
const settings = () => session.files.settings()
const byPath = path => session.files.byPath(path)
function linked(path) {
  return paired().filter(s => s.files.byPath(path)).sort((a, b) =>
    priorities.indexOf(status(a.files.byPath(path), a)) - priorities.indexOf(status(b.files.byPath(path), b)))
}
function switchTo(s) {
  hide()
  wifi(s)
}

const speedNames = { manual: 'Manual', standard: 'Eco', stroke: 'Per stroke', instant: 'Instant' }
const speedIcons = { manual: 'Hand', standard: 'Clock', stroke: 'Refresh', instant: 'Zap' }
let options, badge, openCard, pairing, renderKey
function paint(node, key, text = '') {
  if (node.dataset.sync === key && node.textContent === text) return
  node.dataset.sync = key
  node.replaceChildren(icon(symbols[key], node === $('wifi') ? 18 : 14))
  if (text) node.append(el('span', '', text))
  node.dataset.tip = labels[key]
  node.setAttribute('aria-label', node.id === 'syncStatus' ? 'Sync status · ' + text : labels[key])
}
// Rebuild the lookup once per frame, not once per row or per incoming stroke.
const rows = new Map()
let paintFrame
export function markPage(row) {
  rows.set(row.dataset.note, row)
  scheduleTree()
}
export function resetMarks() { rows.clear() }
function scheduleTree() {
  if (paintFrame || document.hidden) return
  paintFrame = requestAnimationFrame(() => {
    paintFrame = null
    if (document.querySelector('aside').hidden || document.body.classList.contains('focus')) return
    const marks = new Map()
    for (const s of paired()) for (const link of s.files.settings().links) {
      const key = status(link, s), current = marks.get(link.path)
      if (!current || priorities.indexOf(key) < priorities.indexOf(current)) marks.set(link.path, key)
    }
    for (const [path, row] of rows) {
      const key = marks.get(path)
      if (row.syncKey === key) continue
      row.syncKey = key
      let mark = row.querySelector('.syncMark')
      if (!key) { mark?.remove(); continue }
      if (!mark) { mark = el('i', 'syncMark'); row.append(mark) }
      paint(mark, key)
    }
  })
}

function age(time) {
  const minutes = Math.floor((Date.now() - time) / 60000)
  if (minutes < 1) return 'Just now'
  return minutes < 60 ? minutes + ' min ago' : new Date(time).toLocaleString()
}
const manualPairs = () => paired().filter(s => s.syncSpeed() === 'manual')
let hoverEnabled = false
function refresh() {
  const { state } = session
  const cfg = settings()
  const current = byPath(store.path)
  const key = status(current, session)
  const devices = paired()
  const pages = linked(store.path)
  const attention = devices.some(s => deviceStatus(s) === 'conflict')
  const first = pages[0]
  const active = first ? status(first.files.byPath(store.path), first) : 'conflict'
  // Connectivity is independent of the current page's sharing scope.
  const online = devices.filter(s => s.state.phase === 'online')
  const overall = attention ? 'conflict' : online.length ? 'online' :
    devices.map(deviceStatus).sort((a,b) => priorities.indexOf(a) - priorities.indexOf(b))[0] || status(null, session)
  const wifiButton = $('wifi')
  const manual = manualPairs()
  const sync = $('syncNow')
  sync.hidden = !manual.length
  sync.disabled = !manual.some(s => online.includes(s) && !s.paused() && !s.state.requested)
  sync.setAttribute('aria-busy', String(manual.some(s => s.state.requested)))
  const enabled = isIPad && online.some(s => !s.paused() && s.syncSpeed() === 'instant' &&
    s.files.settings().speed?.hover && s.files.byPath(store.path))
  if (hoverEnabled !== enabled) {
    hoverEnabled = enabled
    host('hoverEnabled', { enabled }).catch(() => {})
  }
  paint(wifiButton, overall)
  wifiButton.dataset.tip = 'Wi-Fi sync · ' + labels[overall] +
    (devices.length > 1 ? ' (' + online.length + '/' + devices.length + ')' : '')
  wifiButton.setAttribute('aria-label', wifiButton.dataset.tip)
  badge.hidden = !first && !attention
  const currentScope = activeScope(current, session)
  if (!badge.hidden) {
    const scope = first && activeScope(first.files.byPath(store.path), first)
    const suffix = !scope ? '' : pages.length > 1 ? ' · 2 devices' : scope.kind === 'notebook' ?
      ' · Notebook' : scope.kind === 'folder' ? ' · Folder' : ' · Page'
    const matching = pages.filter(s => status(s.files.byPath(store.path), s) === active)
    const caption = devices.length > 1 && matching.length === 1
      ? labels[active] + ' · ' + first.files.settings().name : labels[active] + suffix
    paint(badge, active, caption)
    badge.dataset.tip = devices.filter(s => s.files.byPath(store.path) || deviceStatus(s) === 'conflict')
      .map(s => s.files.settings().name + ' · ' + labels[status(s.files.byPath(store.path), s)]).join(' / ')
  }
  scheduleTree()
  const stamp = JSON.stringify([session.slot, devices.map(s => [s.files.settings().name, deviceStatus(s)]),
    state.phase, cfg.name, !!cfg.peer, cfg.disconnected, cfg.paused,
    state.remotePaused, state.reason, current?.key, store.path, cfg.links.length, cfg.rules, currentScope, cfg.incomingNotebook, state.issues.size, !!attention])
  if (openCard?.isConnected) {
    if (stamp !== renderKey) fill(openCard)
    openCard.querySelector('.speedPanel')?.reflect()
    for (const row of openCard.querySelectorAll('[data-device]')) {
      const s = sessions[Number(row.dataset.device)]
      const { key, hint } = presence(s, store.path)
      if (row.dataset.state === key && row.lastChild.textContent === hint) continue
      row.dataset.state = key
      row.lastChild.textContent = hint
      row.firstChild.replaceWith(icon(symbols[key], 16))
      row.setAttribute('aria-label', s.files.settings().name + ' · ' + hint)
    }
    const time = openCard.querySelector('.syncTime')
    if (time) time.textContent = current
      ? (state.phase === 'online' && !session.paused() ? labels[key] : '') +
        (current.last ? (state.phase === 'online' && !session.paused() ? ' · ' : 'Last sync · ') + age(current.last) : '')
      : cfg.links.length + ' linked ' + (cfg.links.length === 1 ? 'page' : 'pages')
  }
  renderKey = stamp
  if (pairing?.open && cfg.peer && state.phase === 'online') {
    pairing.close()
    pairing = null
    const connected = session
    toast('Connected to ' + cfg.name, 'Share a page', () => { session = connected; scope() })
    wifi(session)
  }
}
function action(box, title, symbol, perform, hint = '') {
  const b = button(box, title, null, async () => {
    if (b.disabled) return
    b.disabled = true
    try { await perform() }
    catch (e) { toast(e.message) }
    finally { b.disabled = false }
  })
  b.className = 'syncAction'
  b.replaceChildren(icon(symbol, 16), el('span', '', title))
  if (hint) b.append(el('small', '', hint))
  return b
}
function toggle(box, title, value, apply) {
  const b = action(box, title, value ? 'Check' : 'Minus', () => {
    value = !value
    apply(value)
    b.firstChild.replaceWith(icon(value ? 'Check' : 'Minus', 16))
    b.setAttribute('aria-checked', value)
  })
  b.setAttribute('role', 'switch')
  b.setAttribute('aria-checked', value)
  return b
}
function fill(card) {
  const { state } = session
  const cfg = settings(), current = byPath(store.path)
  // Do not detach the active slider during a background status refresh.
  // Detaching it would release pointer capture and reset its animation.
  const speed = cfg.peer ? card.querySelector('.speedPanel') : null
  for (const child of [...card.children]) if (child !== speed) child.remove()
  const header = el('div', 'syncHeading')
  header.append(el('b', '', 'Wi-Fi sync'), el('i'))
  button(header, 'Close', 'X', hide, 15)
  card.insertBefore(header, speed)
  const other = sessions[1 - session.slot]
  const otherCfg = other.files.settings()
  if (paired().length) {
    const list = el('div', 'syncDevices')
    card.insertBefore(list, speed)
    for (const s of paired()) {
      const c = s.files.settings()
      const { key, hint } = presence(s, store.path)
      const row = action(list, c.name, symbols[key], () => { if (s !== session) switchTo(s) }, hint)
      row.dataset.device = s.slot
      row.dataset.state = key
      row.setAttribute('aria-pressed', String(s === session))
      row.setAttribute('aria-label', c.name + ' · ' + hint)
      row.title = c.name
    }
    if (cfg.peer && !otherCfg.peer) action(list, isMac ? (session.client ? 'Add iPad' : 'Add Windows PC') :
      'Add device', 'Plus', () => switchTo(other))
    card.insertBefore(el('hr'), speed)
  }
  if (!cfg.peer) {
    const windows = isMac && session.client
    card.append(el('small', '', windows ? 'On Windows, choose Show QR code, then Copy invitation.' :
      'Pair on the same private Wi-Fi. Choose what to share afterwards.'))
    if (isIPad) action(card, 'Scan QR code', 'Scan', () => connect(true))
    if (!windows) action(card, 'Show QR code', 'Qr', showCode)
    action(card, windows ? 'Enter Windows invitation' : isMac ? 'Enter iPad invitation' : 'Enter invitation',
      'Keyboard', () => connect(false))
    if (isMac && !otherCfg.peer) action(card, windows ? 'Pair with iPad' : 'Pair with Windows',
      windows ? 'Tablet' : 'Monitor', () => switchTo(other))
  } else {
    if (!speed) speedControl(card)
    card.append(el('hr'))
    if (cfg.incomingNotebook && !cfg.rules.some(r => !r.root))
      card.append(el('small', '', cfg.returnNew === false ? 'New pages stay on this device.' :
        'New pages and folders sync both ways.'))
    if (state.phase === 'online' && state.remotePaused) card.append(el('small', '', 'Paused on ' + cfg.name))
    if (state.issues.size) {
      const issue = state.issues.get(store.doc?.id)
      if (issue?.message.includes('large')) card.append(el('small', 'syncCaption',
        store.title(store.path) + ' · Saved locally. Too large to sync with ' + cfg.name + '.'))
      action(card, 'Review changes', 'Alert', review, String(state.issues.size))
    }
    else if (cfg.links.some(l => l.remoteIssue)) card.append(el('small', '', 'Review changes on ' + cfg.name + '.'))
    if (state.phase === 'offline' && state.reason && state.reason.toLowerCase() !== 'offline')
      card.append(el('small', '', state.reason))
    if (state.phase === 'disconnected' && !cfg.disconnected)
      card.append(el('small', '', 'Reconnect on ' + cfg.name + ' to resume.'))
    if (cfg.disconnected) action(card, 'Reconnect', 'Wifi', session.reconnect)
    else if (!cfg.paused && !['online', 'disconnected'].includes(state.phase)) action(card, 'Retry connection', 'Refresh', session.reconnect)
    card.append(el('small', 'syncCaption', current ? scopeName(activeScope(current, session)) : 'This page is not shared'),
      el('small', 'syncTime'))
    if (!cfg.disconnected && state.phase !== 'disconnected') {
      if (!session.paused()) {
        action(card, current ? 'Manage sharing' : 'Share…', current ? 'FolderOpen' : 'FilePlus', () => scope())
        if (cfg.links.length && state.phase === 'online') action(card, 'Sync now', 'Refresh', () => {
          if (session.syncSpeed() === 'manual') session.syncNow()
          else session.now()
          hide()
        })
      }
      if (cfg.paused || !state.remotePaused) action(card, cfg.paused ? 'Resume sync' : 'Pause sync',
        cfg.paused ? 'Play' : 'Pause', () => { cfg.paused = !cfg.paused; changed(); session.now() })
    }
    if ((!current || session.paused() || state.phase === 'disconnected') &&
        (cfg.links.length || cfg.rules.length || cfg.incomingNotebook))
      action(card, 'Manage sharing', 'FolderOpen', manage)
    card.append(el('hr'))
  }
  action(card, 'Sync settings', 'Settings', preferences)
}
export function wifi(target) {
  if (!options) return
  if (openCard?.isConnected) return hide()
  session = target || paired().find(s => deviceStatus(s) === 'conflict') ||
    linked(store.path).find(s => s.state.phase === 'online') ||
    paired().find(s => s.state.phase === 'online') || paired()[0] || session
  popup($('wifi'), pop => {
    openCard = el('div', 'wifiCard')
    pop.append(openCard)
    fill(openCard)
    refresh()
  })
}
async function displayQR(body, code) {
  const { qrcode } = await import('./qrcode.js')
  const qr = qrcode(0, 'M')
  qr.addData(code)
  qr.make()
  const image = el('img', 'syncQr')
  image.alt = 'Private Wi-Fi invitation'
  image.src = qr.createDataURL(5)
  const field = el('input')
  field.readOnly = true
  field.value = code
  field.setAttribute('aria-label', 'Private invitation')
  field.onclick = () => field.select()
  body.replaceChildren(el('p', '', isIPad ? 'On your computer, choose Enter invitation and paste this code within two minutes.' :
    isMac ? 'On iPad, open Wi-Fi sync and scan this code.' :
    'Scan on iPad or copy the private invitation and enter it on your Mac.'), image, field)
  action(body, 'Copy invitation', 'Copy', () => {
    field.select()
    if (document.execCommand('copy')) {
      field.blur()
      toast('Invitation copied. Keep it private.')
    } else toast('Select the invitation and copy it manually.')
  })
}
async function showCode() {
  const target = session
  const { d, body } = modal('Pair a device')
  pairing = d
  body.append(el('p', '', 'Preparing invitation…'))
  window.whyNoteJoin = code => {
    if (d.open && pairing === d) session.pair(code).catch(e => body.append(el('p', 'alert', e.message)))
  }
  d.onclose = () => { window.whyNoteJoin = null; pairing = null; target.cancelPair() }
  try {
    const code = isIPad ? await host('lanOffer') : await session.pair()
    if (!d.open || !pairing) return session.cancelPair()
    await displayQR(body, code)
    if (isIPad) {
      const timer = setTimeout(() => {
        if (body.contains(field) && d.open) {
          body.replaceChildren(el('p', '', 'Invitation expired.'))
          action(body, 'New invitation', 'Refresh', showCode)
        }
      }, 120000)
      const field = body.querySelector('input')
      d.addEventListener('close', () => clearTimeout(timer), { once: true })
    }
  } catch (e) {
    body.replaceChildren(el('p', 'alert', e.message))
    action(body, 'Try again', 'Refresh', showCode)
  }
}
async function connect(scan) {
  const { d, body, submit } = modal('Pair a device')
  const field = el('input')
  const target = session
  d.onclose = () => { if (target.client && !target.files.settings().peer) target.cancelPair() }
  field.placeholder = 'Paste invitation'
  field.autocomplete = 'off'
  field.autocapitalize = 'none'
  field.spellcheck = false
  field.maxLength = 96
  body.append(el('p', '', 'Use the private invitation from your other device.'), field)
  const ok = submit('Connect', async () => {
    if (!field.value.trim()) throw Error('Enter an invitation.')
    await session.pair(field.value.trim())
    if (settings().peer) toast('Connected to ' + settings().name)
    setTimeout(() => { if (!d.open && !openCard?.isConnected) wifi(target) }, 120)
  })
  if (!scan) return field.focus()
  try {
    const code = await host('lanScan')
    if (!code) return d.close()
    field.value = code
    ok.click()
  } catch (e) { body.append(el('p', 'alert', e.message)) }
}
export function pageSync(id) {
  if (id === store.path || !paired().length) return wifi()
  if (paired().length > 1) return chooseDevice(id, false)
  session = paired()[0]
  const link = byPath(id)
  return link ? stopLink(link) : scope(null, id)
}
function chooseDevice(id, folder) {
  const { body } = modal('Wi-Fi sync · ' + store.title(id))
  for (const s of paired()) {
    const link = !folder && s.files.byPath(id)
    action(body, s.files.settings().name, symbols[deviceStatus(s)], () => {
      session = s
      if (link) stopLink(link)
      else scope(folder ? id : null, folder ? store.path : id, true)
    }, link ? 'Stop sync…' : 'Share…')
  }
}
export function scope(folder = null, selected = store.path, chosen = false) {
  if (folder && !chosen && paired().length > 1) return chooseDevice(folder, true)
  if (!settings()?.peer && paired().length) session = paired()[0]
  const { state } = session
  const cfg = settings(), dir = folder ?? store.parent(selected)
  if (!cfg?.peer) return wifi()
  const { body, submit } = modal('Share with ' + cfg.name)
  const link = folder ? null : byPath(selected)
  const active = link ? activeScope(link, session) : folder ? sharedScope(cfg, folder, true) : null
  const current = active?.kind === 'notebook' ? 'all' :
    active?.kind === 'folder' && dir ? 'folder' : link ? 'page' : null
  let choice, keep = cfg.keep
  const rows = []
  let start
  const description = el('p')
  function select(option) {
    choice = option
    for (const [value, b] of rows) {
      b.setAttribute('aria-pressed', option === value)
      b.classList.toggle('sel', option === value)
    }
    start.disabled = rows.some(([key, , covered]) => key === choice && covered)
    structure.hidden = start.disabled
    if (start.disabled) {
      description.textContent = 'Currently syncing · ' + scopeName(active)
      return
    }
    const count = pages().length
    description.textContent = count + (count === 1 ? ' page' : ' pages') +
      (choice === 'page' ? ' · Edits sync both ways.' :
        choice === 'all' && keep ? ' · New pages and folders sync both ways.' : ' · Includes future pages here. Edits sync both ways.')
  }
  function pages() {
    if (choice === 'page') return [selected]
    return store.library.pages.filter(p => choice === 'all' || under(p, dir))
  }
  for (const [key, text, symbol, hint] of [
    ...(!folder ? [['page', 'This page', 'FilePenLine', store.title(selected)]] : []),
    ...(dir ? [['folder', 'This folder', 'Folder', store.title(dir)]] : []),
    ['all', 'Entire notebook', 'NotebookPen', 'All folders'],
  ]) {
    const covered = key === current || (key === 'page' && !!link) ||
      (key === 'folder' && (current === 'all' || !!sharedScope(cfg, dir, true))) ||
      (key === 'all' && cfg.rules.some(r => !r.root))
    const note = key === current ? 'Active' : covered ? 'Included' : hint
    const b = action(body, text, key === current ? 'Check' : symbol, () => select(key), note)
    b.disabled = covered
    if (key === current) b.classList.add('activeScope')
    rows.push([key, b, covered])
  }
  const structure = toggle(body, 'Keep folder structure', keep, value => { keep = value; select(choice) })
  body.append(description)
  if (link) {
    action(body, 'Stop syncing this page', 'Unlink', () => stopLink(link), store.title(selected))
    action(body, 'All shared pages and folders', 'FolderOpen', manage, String(cfg.links.length))
  }
  start = submit('Start sync', async () => {
    if (choice === 'page' ? byPath(selected) :
        choice === 'all' ? cfg.rules.some(r => !r.root) : sharedScope(cfg, dir, true))
      throw Error('Already included in sync.')
    const list = pages()
    if (choice === 'page' && !store.library.pages.includes(selected))
      throw Error('Page moved. Choose it again.')
    // Start a scope as a group. A single invalid page must not leave the
    // rest shared without the user knowing what succeeded.
    const previous = [...cfg.links], exclusions = [...cfg.exclude]
    state.selecting = true
    try {
      await fileTask(async () => {
        for (const path of list) await session.files.sharePage(path, keep)
      })
    } catch (e) {
      cfg.links = previous
      cfg.exclude = exclusions
      changed()
      throw e
    } finally { state.selecting = false }
    if (choice !== 'page') {
      const root = choice === 'all' ? '' : dir
      cfg.rules = cfg.rules.filter(r => r.root !== root && !under(r.root, root))
      cfg.rules.push({ root, keep })
    }
    cfg.keep = keep
    changed()
    session.now()
    await store.syncPrefs()
    toast('Sharing ' + list.length + (list.length === 1 ? ' page' : ' pages'))
  })
  select(current || (folder ? 'folder' : 'page'))
}
function stopLink(l) {
  const { body, submit } = modal('Stop syncing with ' + settings().name + '?')
  body.append(el('p', '', 'Both devices keep their copies of “' + store.title(l.path) + '”.'))
  submit('Stop sync', () => session.skip(l))
}
function manage() {
  const cfg = settings()
  const { body } = modal('Sharing · ' + settings().name)
  const incoming = new Set(cfg.links.filter(l => l.remoteScope).map(l => scopeName(l.remoteScope)))
  if (incoming.size) body.append(el('small', 'caption', 'From ' + cfg.name + ' · ' + [...incoming].join(', ')))
  if (cfg.incomingNotebook && !cfg.rules.some(r => !r.root))
    toggle(body, 'Share new pages and folders from here', cfg.returnNew !== false, on => {
      cfg.returnNew = on
      if (!on) cfg.future = []
      changed()
    })
  if (cfg.rules.length) body.append(el('small', 'caption', 'Auto-share new pages'))
  if (!cfg.rules.length && !cfg.links.length) body.append(el('p', '', 'No shared pages.'))
  for (const rule of cfg.rules) action(body, rule.root || 'Entire notebook', 'Folder', () => {
    const prompt = modal('Stop sharing ' + (rule.root || 'the entire notebook') + '?')
    const list = cfg.links.filter(l => under(l.path, rule.root))
    prompt.body.append(el('p', '', 'Both devices keep their files. Choose which pages should stay linked.'))
    function stop(all) {
      cfg.rules = cfg.rules.filter(r => r !== rule && !(all && under(r.root, rule.root)))
      if (all) session.skip(list)
      else changed()
      manage()
    }
    action(prompt.body, 'Only stop adding new pages', 'Folder', () => stop(false))
    if (list.length) action(prompt.body, 'Stop syncing all pages here', 'Unlink', () => stop(true), String(list.length))
  }, 'Stop sharing…')
  if (cfg.links.length) body.append(el('small', 'caption', 'Linked pages'))
  for (const l of cfg.links) {
    const row = el('div', 'syncRow')
    action(row, l.path, symbols[status(l, session)], () => {
      $('dialog').close()
      options.open(l.path)
    }, activeScope(l, session).kind === 'page' || status(l, session) !== 'done' ? labels[status(l, session)] :
      activeScope(l, session).kind === 'notebook' ? 'Notebook' : 'Folder')
    button(row, 'Stop syncing ' + l.path, 'Unlink', () => stopLink(l))
    body.append(row)
  }
}
function review() {
  const { state } = session
  const { body } = modal('Review changes')
  for (const { peer, message } of state.issues.values()) {
    body.append(el('b', '', peer.name || peer.path), el('p', '', message))
    const choice = (title, value, symbol) => action(body, title, symbol, async () => {
      await session.resolve(peer, value)
      $('dialog').close()
    })
    if (message.startsWith('Name already')) choice('Keep both with different names', 'both', 'Copy')
    else if (session.client && session.files.byID(peer.id) && /Conflicting|common revision|Both devices/.test(message)) {
      body.append(el('p', '', 'Keep a recovery copy here, then choose the version for both devices.'))
      choice('Use this version', 'local', isIPad ? 'Tablet' : 'Monitor')
      choice('Use the version on ' + settings().name, 'other', 'Monitor')
    } else choice('Try again', 'retry', 'Refresh')
    action(body, 'Leave unlinked', 'Unlink', () => { session.skip(peer); $('dialog').close() })
  }
}
function speedControl(parent) {
  const owner = session
  const panel = el('div', 'speedPanel')
  const modes = Object.keys(speedNames)
  const hints = ['Use Sync next to Wi-Fi to exchange changes.', 'Groups edits to save battery.', 'Sends each stroke on pen lift.',
    'Shows ink as you write. Uses more battery.']
  const title = el('div', 'speedTitle')
  const current = el('span')
  title.append(el('b', '', 'Sync speed'), current)
  const slider = el('input')
  Object.assign(slider, { type: 'range', min: '0', max: String(modes.length - 1), step: '1' })
  slider.setAttribute('aria-label', 'Sync speed')
  const rail = el('div', 'speedRail')
  const thumb = el('div', 'speedKnob')
  const track = el('div', 'speedLine')
  const flow = el('div', 'speedFlow')
  track.setAttribute('aria-hidden', 'true')
  particles(flow)
  track.append(flow)
  rail.append(track, thumb, slider)
  const labels = el('div', 'syncSpeed')
  const hint = el('small', 'speedHint')
  panel.append(title, rail, labels, hint)
  const hover = button(panel, 'Pencil hover', null, () => {
    owner.setSpeed('instant', !owner.files.settings().speed?.hover)
    panel.reflect()
  })
  hover.className = 'hoverOption'
  hover.setAttribute('role', 'switch')
  hover.append(el('span', 'switch'))
  parent.append(panel)
  const buttons = modes.map((mode, i) => {
    const b = button(labels, speedNames[mode], null, () => apply(i))
    b.prepend(icon(speedIcons[mode], 12))
    return b
  })
  function display(i, fraction) {
    const mode = modes[i]
    panel.style.setProperty('--speed', fraction * 100 + '%')
    const text = mode === 'manual' && owner.state.phase === 'online' && owner.state.compactInk === false
      ? 'Update the other device to use Manual.' : mode === 'instant' && owner.state.phase === 'online' && owner.state.supportsInk === false
      ? 'Sending on pen lift. Update the other device for Instant.' : hints[i]
    if (hint.textContent !== text) hint.textContent = text
    if (panel.dataset.mode === mode) return
    panel.dataset.mode = mode
    slider.value = String(i)
    slider.setAttribute('aria-valuetext', speedNames[mode])
    current.textContent = speedNames[mode]
    buttons.forEach((b, index) => b.setAttribute('aria-pressed', String(i === index)))
  }
  let committed
  panel.reflect = () => {
    if (rail.classList.contains('dragging')) return
    const mode = owner.syncSpeed(), i = modes.indexOf(mode)
    display(i, i / (modes.length - 1))
    hover.hidden = mode !== 'instant' || !(isIPad || owner.state.tablet)
    const enabled = !!owner.files.settings().speed?.hover
    hover.setAttribute('aria-checked', String(enabled))
    hover.lastChild.classList.toggle('on', enabled)
    if (mode === committed) return
    if (committed && mode === 'instant') discharge(panel, rail)
    else panel.querySelector('.speedFlash')?.remove()
    committed = mode
  }
  function apply(i) {
    const replay = modes[i] === 'instant' && owner.syncSpeed() === 'instant'
    owner.setSpeed(modes[i])
    panel.reflect()
    if (replay) discharge(panel, rail)
  }
  slider.oninput = () => apply(slider.valueAsNumber)
  dragSpeed(rail, slider, thumb, (index, fraction) => {
    panel.querySelector('.speedFlash')?.remove()
    display(index, fraction)
  }, apply, panel.reflect)
  panel.reflect()
}
function preferences() {
  const cfg = settings()
  const { body } = modal(cfg.peer ? 'Sync settings · ' + cfg.name : 'Sync settings')
  if (!cfg.peer) speedControl(body)
  toggle(body, 'Reconnect when WhyNote opens', cfg.auto, value => { cfg.auto = value; changed() })
  toggle(body, 'Keep folder structure by default', cfg.keep, value => { cfg.keep = value; changed() })
  if (!cfg.peer) return
  if (paired().length > 1) body.append(el('p', '', 'These settings apply to ' + cfg.name +
    ' only. A shared page can still sync through another device.'))
  else body.append(el('p', '', 'To pair with ' + cfg.name + ' again, forget the pairing on both devices.'))
  if (!cfg.disconnected) action(body, 'Disconnect device', 'Offline', async () => {
    await session.disconnect()
    $('dialog').close()
  })
  action(body, 'Forget device', 'Unlink', () => {
    const prompt = modal('Forget ' + cfg.name + '?')
    prompt.body.append(el('p', '', 'Stop all sharing and erase the pairing on this device. Both devices keep their local pages.'))
    prompt.submit('Forget device', () => session.disconnect(true), true)
  })
}
export function setupWifi(api) {
  options = api
  const sync = button($('wifi').parentElement, 'Sync now', 'Refresh', () => {
    for (const s of manualPairs()) if (s.state.phase === 'online') s.syncNow()
  })
  sync.id = 'syncNow'
  $('wifi').before(sync)
  badge = button($('status'), 'Sync status', null, () => {
    wifi(linked(store.path)[0])
  })
  badge.id = 'syncStatus'
  $('saveState').after(badge)
  setup(options)
  session = paired()[0] || sessions[0]
  document.addEventListener('visibilitychange', scheduleTree)
  window.addEventListener('wifiState', refresh)
  refresh()
}
