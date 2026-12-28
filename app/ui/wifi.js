import { $, el, modal, toast, isIPad, host, button, icon, popup, hide, segments } from './ui.js'
import * as store from './store.js'
import { settings, byPath, changed, fileTask, sharePage, byID } from './syncFiles.js'
import { under, sharedScope } from './links.js'
import { setSpeed, syncSpeed, setup, pair, cancelPair, state, paused, now, skip, resolve, disconnect, reconnect } from './peer.js'

const speedNames = { standard: 'Standard', continuous: 'Continuous', stroke: 'Per stroke' }
const speedIcons = { standard: 'Clock', continuous: 'Refresh', stroke: 'Zap' }
const labels = {
  idle: 'Not paired', pairing: 'Waiting for device', online: 'Connected', offline: 'Offline',
  retrying: 'Reconnecting…', disconnected: 'Disconnected', syncing: 'Syncing…', done: 'Synced',
  paused: 'Paused', pending: 'Pending', conflict: 'Needs attention',
}
const symbols = {
  idle: 'Wifi', pairing: 'Qr', online: 'Wifi', offline: 'Offline', retrying: 'Refresh',
  disconnected: 'Offline', syncing: 'Refresh', done: 'Check', paused: 'Pause',
  pending: 'Clock', conflict: 'Alert',
}
let options, badge, openCard, pairing, renderKey
function activeScope(link) {
  if (!link) return null
  const local = sharedScope(settings(), link.path)
  if (local?.kind === 'notebook') return local
  if (link.remoteScope?.kind === 'notebook') return link.remoteScope
  return local || link.remoteScope || { kind: 'page' }
}
function scopeName(scope) {
  if (!scope) return 'Not shared'
  if (scope.kind === 'notebook') return 'Entire notebook'
  if (scope.kind === 'folder') return scope.root ? 'Folder · ' + scope.root : 'Folder'
  return 'This page'
}
function status(l) {
  if (l?.problem || l?.remoteIssue) return 'conflict'
  if (state.phase !== 'online') return state.phase
  if (paused()) return 'paused'
  if (!l) return 'online'
  if (state.busy.has(l.id)) return 'syncing'
  return l.tag === l.synced ? 'done' : 'pending'
}
function paint(node, key, text = '') {
  if (node.dataset.sync === key && node.textContent === text) return
  node.dataset.sync = key
  node.replaceChildren(icon(symbols[key], node === $('wifi') ? 18 : 14))
  if (text) node.append(el('span', '', text))
  node.dataset.tip = labels[key]
  node.setAttribute('aria-label', node.id === 'syncStatus' ? 'Sync status · ' + text : labels[key])
}
export function markPage(row) {
  if (!settings()) return
  const l = byPath(row.dataset.note)
  let mark = row.querySelector('.syncMark')
  if (!l) { mark?.remove(); return }
  if (!mark) { mark = el('i', 'syncMark'); row.append(mark) }
  paint(mark, status(l))
}
function age(time) {
  const minutes = Math.floor((Date.now() - time) / 60000)
  if (minutes < 1) return 'Just now'
  return minutes < 60 ? minutes + ' min ago' : new Date(time).toLocaleString()
}
function refresh() {
  const cfg = settings()
  const current = byPath(store.path)
  const key = status(current)
  const attention = state.issues.size || cfg.links.some(l => l.problem || l.remoteIssue)
  const overall = attention ? 'conflict' : status(null)
  const wifiButton = $('wifi')
  paint(wifiButton, overall)
  wifiButton.dataset.tip = 'Wi-Fi sync · ' + labels[attention ? 'conflict' : key]
  wifiButton.setAttribute('aria-label', wifiButton.dataset.tip)
  badge.hidden = !current && !attention
  const currentScope = activeScope(current)
  if (!badge.hidden) {
    const suffix = !currentScope ? '' : currentScope.kind === 'notebook' ? ' · Notebook' :
      currentScope.kind === 'folder' ? ' · Folder' : ' · Page'
    paint(badge, current ? key : 'conflict', labels[current ? key : 'conflict'] + suffix)
    badge.dataset.tip = current ? scopeName(currentScope) : labels.conflict
  }
  for (const row of document.querySelectorAll('#tree .page')) markPage(row)
  const stamp = JSON.stringify([state.phase, cfg.name, !!cfg.peer, cfg.disconnected, cfg.paused,
    state.remotePaused, state.reason, current?.key, store.path, cfg.links.length, cfg.rules, currentScope, syncSpeed(), state.issues.size, !!attention])
  if (openCard?.isConnected) {
    if (stamp !== renderKey) fill(openCard)
    const time = openCard.querySelector('.syncTime')
    if (time) time.textContent = current
      ? labels[key] + (current.last ? ' · ' + age(current.last) : '')
      : cfg.links.length + ' linked ' + (cfg.links.length === 1 ? 'page' : 'pages')
  }
  renderKey = stamp
  if (pairing?.open && cfg.peer && state.phase === 'online') {
    pairing.close()
    pairing = null
    toast('Connected to ' + cfg.name, 'Share a page', () => scope())
    wifi()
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
  const cfg = settings(), current = byPath(store.path)
  card.replaceChildren()
  const header = el('div', 'syncHeading')
  header.append(el('b', '', 'Wi-Fi sync'), el('i'))
  button(header, 'Close', 'X', hide, 15)
  card.append(header)
  if (!cfg.peer) {
    card.append(el('small', '', 'Pair two devices on the same private Wi-Fi.'))
    if (isIPad) action(card, 'Scan QR code', 'Scan', () => connect(true))
    action(card, 'Show QR code', 'Qr', showCode)
    action(card, 'Enter invitation', 'Keyboard', () => connect(false))
  } else {
    const details = el('div', 'syncDetails')
    const peer = el('div')
    const detail = state.phase !== 'online' ? labels[state.phase] :
      cfg.paused ? 'Sync paused' : state.remotePaused ? 'Paused on ' + cfg.name : 'Connected'
    peer.append(el('b', '', cfg.name), el('small', '', detail))
    details.append(icon(isIPad ? 'Monitor' : 'Tablet', 21), peer)
    card.append(details)
    if (state.issues.size) action(card, 'Review changes', 'Alert', review, String(state.issues.size))
    else if (cfg.links.some(l => l.remoteIssue)) card.append(el('small', '', 'Review changes on ' + cfg.name + '.'))
    if (state.phase === 'offline' && state.reason)
      card.append(el('small', '', state.reason))
    if (state.phase === 'disconnected' && !cfg.disconnected)
      card.append(el('small', '', 'Reconnect on ' + cfg.name + ' to resume.'))
    if (cfg.disconnected) action(card, 'Reconnect', 'Wifi', reconnect)
    else if (!['online', 'disconnected'].includes(state.phase)) action(card, 'Retry connection', 'Refresh', reconnect)
    card.append(el('hr'), el('small', 'syncCaption', current ? scopeName(activeScope(current)) : 'This page is not shared'),
      el('small', 'syncTime'))
    if (!cfg.disconnected && state.phase !== 'disconnected') {
      if (!paused()) {
        action(card, current ? 'Sharing scope…' : 'Share…', 'FilePlus', () => scope())
        if (cfg.links.length) action(card, 'Sync now', 'Refresh', () => { now(); hide() })
      }
      if (cfg.paused || !state.remotePaused) action(card, cfg.paused ? 'Resume sync' : 'Pause sync',
        cfg.paused ? 'Play' : 'Pause', () => { cfg.paused = !cfg.paused; changed(); now() })
    }
    if (current) action(card, 'Stop syncing this page', 'Unlink', () => stopLink(current))
    if (cfg.links.length || cfg.rules.length) action(card, 'Manage sharing', 'FolderOpen', manage)
    card.append(el('hr'))
    if (!cfg.disconnected) action(card, 'Disconnect device', 'Offline', () => disconnect())
  }
  const mode = syncSpeed()
  const settingsButton = action(card, 'Sync settings', 'Settings', preferences, speedNames[mode])
  settingsButton.lastChild.prepend(icon(speedIcons[mode], 14))
}
export function wifi() {
  if (!options) return
  if (openCard?.isConnected) return hide()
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
    'On iPad, open Wi-Fi sync and scan this code. Keep the invitation private.'), image, field)
  action(body, 'Copy invitation', 'Copy', () => {
    field.select()
    if (document.execCommand('copy')) {
      field.blur()
      toast('Invitation copied. Keep it private.')
    } else toast('Select the invitation and copy it manually.')
  })
}
async function showCode() {
  const { d, body } = modal('Pair a device')
  pairing = d
  body.append(el('p', '', 'Preparing invitation…'))
  window.whyNoteJoin = code => {
    if (d.open && pairing === d) pair(code).catch(e => body.append(el('p', 'alert', e.message)))
  }
  d.onclose = () => { window.whyNoteJoin = null; pairing = null; cancelPair() }
  try {
    const code = isIPad ? await host('lanOffer') : await pair()
    if (!d.open || !pairing) return cancelPair()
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
  d.onclose = () => { if (isIPad && !settings().peer) cancelPair() }
  field.placeholder = 'Paste invitation'
  field.autocomplete = 'off'
  field.autocapitalize = 'none'
  field.spellcheck = false
  field.maxLength = 96
  body.append(el('p', '', 'Use the private invitation from your other device.'), field)
  const ok = submit('Connect', async () => {
    if (!field.value.trim()) throw Error('Enter an invitation.')
    await pair(field.value.trim())
    if (settings().peer) toast('Connected to ' + settings().name)
    setTimeout(() => { if (!d.open && !openCard?.isConnected) wifi() }, 120)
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
  if (id === store.path || !settings().peer) return wifi()
  const link = byPath(id)
  return link ? stopLink(link) : scope(null, id)
}
export function scope(folder = null, selected = store.path) {
  const cfg = settings(), dir = folder ?? store.parent(selected)
  if (!cfg?.peer) return wifi()
  const { body, submit } = modal('Share with ' + cfg.name)
  const link = folder ? null : byPath(selected)
  const active = link ? activeScope(link) : folder ? sharedScope(cfg, folder, true) : null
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
      (choice === 'page' ? ' · Edits sync both ways.' : ' · Includes future pages here. Edits sync both ways.')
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
  const structure = toggle(body, 'Keep folder structure', keep, value => { keep = value })
  body.append(description)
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
        for (const path of list) await sharePage(path, keep)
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
    now()
    await store.syncPrefs()
    toast('Sharing ' + list.length + (list.length === 1 ? ' page' : ' pages'))
  })
  select(current || (folder ? 'folder' : 'page'))
}
function stopLink(l) {
  const { body, submit } = modal('Stop syncing this page?')
  body.append(el('p', '', 'Both devices keep their copies of “' + store.title(l.path) + '”.'))
  submit('Stop sync', () => skip(l))
}
function manage() {
  const cfg = settings()
  const { body } = modal('Manage sharing')
  const incoming = new Set(cfg.links.filter(l => l.remoteScope).map(l => scopeName(l.remoteScope)))
  if (incoming.size) body.append(el('small', 'caption', 'From ' + cfg.name + ' · ' + [...incoming].join(', ')))
  if (cfg.rules.length) body.append(el('small', 'caption', 'Auto-share new pages'))
  if (!cfg.rules.length && !cfg.links.length) body.append(el('p', '', 'No shared pages.'))
  for (const rule of cfg.rules) action(body, rule.root || 'Entire notebook', 'Folder', () => {
    const prompt = modal('Stop sharing ' + (rule.root || 'the entire notebook') + '?')
    const list = cfg.links.filter(l => under(l.path, rule.root))
    prompt.body.append(el('p', '', 'Both devices keep their files. Choose which pages should stay linked.'))
    function stop(all) {
      cfg.rules = cfg.rules.filter(r => r !== rule && !(all && under(r.root, rule.root)))
      if (all) skip(list)
      else changed()
      manage()
    }
    action(prompt.body, 'Only stop adding new pages', 'Folder', () => stop(false))
    if (list.length) action(prompt.body, 'Stop syncing all pages here', 'Unlink', () => stop(true), String(list.length))
  }, 'Stop sharing…')
  if (cfg.links.length) body.append(el('small', 'caption', 'Linked pages'))
  for (const l of cfg.links) {
    const row = el('div', 'syncRow')
    action(row, l.path, symbols[status(l)], () => {
      $('dialog').close()
      options.open(l.path)
    }, activeScope(l).kind === 'page' || status(l) !== 'done' ? labels[status(l)] :
      activeScope(l).kind === 'notebook' ? 'Notebook' : 'Folder')
    button(row, 'Stop syncing ' + l.path, 'Unlink', () => stopLink(l))
    body.append(row)
  }
}
function review() {
  const { body } = modal('Review changes')
  for (const { peer, message } of state.issues.values()) {
    body.append(el('b', '', peer.name || peer.path), el('p', '', message))
    const choice = (title, value, symbol) => action(body, title, symbol, async () => {
      await resolve(peer, value)
      $('dialog').close()
    })
    if (message.startsWith('Name already')) choice('Keep both with different names', 'both', 'Copy')
    else if (isIPad && byID(peer.id) && /Conflicting|common revision|Both devices/.test(message)) {
      body.append(el('p', '', 'Keep a recovery copy on iPad, then choose the version for both devices.'))
      choice('Use the iPad version', 'local', 'Tablet')
      choice('Use the desktop version', 'other', 'Monitor')
    } else choice('Try again', 'retry', 'Refresh')
    action(body, 'Leave unlinked', 'Unlink', () => { skip(peer); $('dialog').close() })
  }
}
function preferences() {
  const cfg = settings()
  const { body } = modal('Sync settings')
  body.append(el('small', 'caption', 'Sync speed'))
  const hints = {
    standard: 'Groups edits to save battery.',
    continuous: 'Sends changes several times a second as you write.',
    stroke: 'Sends on pen lift. Best for teaching. Uses more battery.',
  }
  const hint = el('p', 'speedHint', hints[syncSpeed()])
  const speeds = segments(body, speedNames,
    syncSpeed(), mode => { setSpeed(mode); hint.textContent = hints[mode] })
  Object.values(speedIcons).forEach((symbol, i) => speeds.children[i].prepend(icon(symbol, 16)))
  speeds.classList.add('syncSpeed')
  speeds.setAttribute('role', 'group')
  speeds.setAttribute('aria-label', 'Sync speed')
  body.append(hint)
  function reflect() {
    const mode = syncSpeed()
    hint.textContent = hints[mode]
    for (const [i, key] of Object.keys(hints).entries()) {
      speeds.children[i].classList.toggle('sel', key === mode)
      speeds.children[i].setAttribute('aria-pressed', key === mode)
    }
  }
  window.addEventListener('wifiState', reflect)
  $('dialog').addEventListener('close', () => window.removeEventListener('wifiState', reflect), { once: true })
  toggle(body, 'Reconnect when WhyNote opens', cfg.auto, value => { cfg.auto = value; changed() })
  toggle(body, 'Keep folder structure by default', cfg.keep, value => { cfg.keep = value; changed() })
  if (!cfg.peer) return
  body.append(el('p', '', 'Paired with ' + cfg.name + '. To pair again from scratch, forget the pairing on both devices.'))
  action(body, 'Forget device', 'Unlink', () => {
    const prompt = modal('Forget ' + cfg.name + '?')
    prompt.body.append(el('p', '', 'Stop all sharing and erase the pairing on this device. Both devices keep their local pages.'))
    prompt.submit('Forget device', () => disconnect(true), true)
  })
}
export function setupWifi(api) {
  options = api
  badge = button($('status'), 'Sync status', null, wifi)
  badge.id = 'syncStatus'
  $('saveState').after(badge)
  setup(options)
  window.addEventListener('wifiState', refresh)
  refresh()
}
