import { $, el, modal, toast, isIPad, host, button } from './ui.js'
import * as store from './store.js'
import { busy, redrawRemote } from './drawing.js'
import { equal } from './sync.js'
import { respond, combine, push, reconcile } from './exchange.js'

let session
function status(s, label) {
  if (s !== session) return
  s.badge.textContent = label
}
function ready(s, readOnly = false) {
  return s === session && s.page === store.doc?.id && !s.blocked() && !busy() &&
    !$('inlineText') && (readOnly || !$('dialog').open) && !document.hidden
}
function stop(s) {
  if (session !== s) return
  session = null
  s.badge.remove()
  clearTimeout(s.timer)
  if (!isIPad) host('lanStop').catch(e => toast(e.message))
}
function start(s) {
  session = s
  s.badge = el('span')
  $('status').prepend(s.badge)
  s.watch = setInterval(() => {
    if (session !== s) return clearInterval(s.watch)
    if (!s.blocked() && store.doc?.id !== s.page) {
      stop(s)
      toast('Wi-Fi sync stopped on page change.')
    }
  }, 500)
  status(s, isIPad ? 'Connecting…' : 'Sharing')
}

// Keep network messages separate from privileged notebook commands.
async function serve(s, message) {
  const readOnly = message.op === 'get'
  if (!ready(s, readOnly) || s.saving) return { retry: true }
  s.saving = true
  try {
    await store.flush()
    if (!ready(s, readOnly)) return { retry: true }
    const data = respond({
      tag: store.changeTag, doc: store.doc, assets: store.assets, name: store.title(store.path),
    }, message)
    if (message.op !== 'put' || data.retry) return data
    store.applyRemote(data)
    const tag = store.changeTag
    redrawRemote()
    await store.flush()
    return { tag }
  } finally {
    s.saving = false
  }
}
if (!isIPad) window.chrome?.webview?.addEventListener('message', async ({ data }) => {
  if (data.event !== 'lan' || !session) return
  const s = session
  let result
  try {
    result = await serve(s, JSON.parse(data.text))
    if (!result.retry) status(s, 'Sharing')
  } catch {
    status(s, 'Sync paused')
    result = { error: 'Windows could not apply or save this update.' }
  }
  if (session === s) await host('lanReply', { request: data.request, text: JSON.stringify(result) })
})

async function exchange(s, request) {
  const text = JSON.stringify(request)
  if (new TextEncoder().encode(text).length > 16777216) throw Error('Update too large for Wi-Fi sync.')
  let reply
  try {
    reply = await host('lanExchange', { invite: s.invite, text })
  } catch (e) {
    e.offline = true
    throw e
  }
  const result = JSON.parse(reply)
  if (result.error) throw Error(result.error)
  return result
}
async function checkpoint(page, path, base) {
  await host('lanCheckpoint', { page, text: JSON.stringify({ path, base }) })
}
async function join(invite, go, blocked) {
  const s = { invite, blocked }
  const data = await exchange(s, { op: 'get' })
  if (data.retry) throw Error('Close the dialog on Windows and try again.')
  const id = data.doc?.id
  if (typeof id !== 'string' || !id || !data.tag) throw Error('Invalid page.')
  data.assets = combine({}, data.assets)
  store.validate(data)
  const saved = await host('lanCheckpoint', { page: id })
  let path
  if (saved) {
    const last = JSON.parse(saved)
    path = last.path
    if (!store.library.pages.includes(path) || last.base.id !== id)
      throw Error('Restore the previously linked page at its original location first.')
    s.base = last.base
  } else {
    // Never replace an unrelated local page, including a namesake.
    const name = String(data.name).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 56) || 'Page'
    path = name + ' (Wi-Fi)'
    let i = 2
    while (store.library.pages.includes(path)) path = name + ' (Wi-Fi ' + i++ + ')'
    await store.create(path, data)
    s.base = data.doc
    await checkpoint(id, path, s.base)
  }
  await go(path)
  if (store.path !== path || store.doc.id !== id) throw Error('Cannot open the linked page.')
  s.page = id
  start(s)
  s.timer = setTimeout(() => tick(s), 50)
}

// The PC has already saved this snapshot. A new Pencil stroke must not
// invalidate its acknowledgement or be included in its saved revision.
async function accept(s) {
  const { sent, common, files, tag, local, path } = s.pending
  let version = local
  if (!equal(sent, common)) {
    // Only remote changes need to wait for the editor to become idle.
    if (!ready(s)) return
    const next = store.changeTag === local ? common : reconcile(sent, common, store.doc)
    if (!equal(next, store.doc)) {
      store.applyRemote({ doc: structuredClone(next), assets: { ...files, ...store.assets } })
      redrawRemote()
    }
    version = equal(next, common) ? store.changeTag : null
    await store.flush()
  }
  if (session !== s || store.doc?.id !== s.page) return
  await checkpoint(s.page, path, common)
  s.base = common
  s.tag = tag
  s.local = version
  s.pending = null
  status(s, version === store.changeTag && !busy() ? 'Synced' : 'Syncing…')
}

async function round(s) {
  if (s.pending) return accept(s)
  if (!ready(s)) return
  await store.flush()
  if (!ready(s)) return
  const local = store.changeTag, path = store.path
  const response = await exchange(s, {
    op: 'get', page: s.page, tag: s.tag, known: Object.keys(store.assets),
  })
  if (response.retry || !ready(s) || local !== store.changeTag) return
  if (response.tag === s.tag && local === s.local) {
    status(s, 'Synced')
    return
  }
  const files = combine(store.assets, response.assets || {})
  const pc = response.doc || s.base
  store.validate({ doc: pc, assets: files })
  const sent = structuredClone(store.doc)
  const next = reconcile(s.base, pc, sent)
  store.validate({ doc: next, assets: files })
  const request = push(pc, next, files, response.tag)
  let tag = response.tag
  if (request) {
    const ack = await exchange(s, request)
    if (ack.retry) return
    tag = ack.tag
  }
  if (session !== s || store.doc?.id !== s.page) return
  s.pending = { sent, common: next, files, tag, local, path }
  await accept(s)
}
async function tick(s) {
  let delay = 1200
  try {
    await round(s)
  } catch (e) {
    if (session !== s) return
    if (!e.offline) {
      stop(s)
      toast(e.message)
      return
    }
    status(s, 'Reconnecting…')
    delay = 3500
  }
  if (session === s) s.timer = setTimeout(() => tick(s), delay)
}

export function wifi(go, blocked) {
  const { body, submit, close } = modal('Wi-Fi sync · Preview')
  const field = el('input')
  field.placeholder = 'Paste invitation from Windows'
  field.setAttribute('aria-label', 'Wi-Fi invitation')
  field.autocomplete = 'off'
  field.autocapitalize = 'none'
  field.spellcheck = false
  field.style.width = '100%'
  field.maxLength = 96
  function active(s) {
    body.replaceChildren(el('p', '', 'Keep this page open on both devices. Switching pages stops sync.'))
    if (!isIPad) {
      field.readOnly = true
      field.value = s.invite
      field.onclick = () => field.select()
      const image = el('img')
      image.alt = 'Private Wi-Fi invitation'
      image.style.cssText = 'display:block;margin:10px auto;max-width:100%'
      body.append(el('p', '', 'Scan with WhyNote on iPad. Keep this invitation private.'), image, field)
      import('./qrcode.js').then(({ qrcode }) => {
        const qr = qrcode(0, 'M')
        qr.addData(s.invite)
        qr.make()
        image.src = qr.createDataURL(5)
      }).catch(() => image.remove())
      button(body, 'Copy invitation', null, () => {
        field.select()
        if (!document.execCommand('copy')) field.focus()
      })
    }
    $('buttons').replaceChildren()
    button($('buttons'), 'Stop sync', null, () => { stop(s); close() })
    button($('buttons'), 'Done', null, close).className = 'primary'
  }
  if (session) return active(session)
  body.append(el('p', '', isIPad
    ? 'Scan the code in WhyNote on your PC or paste its invitation. The first connection creates a local page.'
    : 'Share this page only on a trusted private network. Anyone with the invitation can view and edit it.'))
  if (isIPad) {
    body.append(field)
    const scan = button(body, 'Scan QR code', null, async () => {
      scan.disabled = true
      try {
        const value = await host('lanScan')
        if (value && field.isConnected) {
          field.value = value
          connect.click()
        }
      } catch (error) {
        scan.textContent = error.message
      } finally {
        scan.disabled = false
      }
    })
    const connect = submit('Connect', () => join(field.value.trim(), go, blocked))
  } else {
    const b = button($('buttons'), 'Share this page', null, async () => {
      b.disabled = true
      const page = store.doc.id
      try {
        // Persist migrated legacy IDs before handing out a common snapshot.
        store.dirty()
        await store.flush()
        const invite = await host('lanStart')
        if (!$('dialog').open || !b.isConnected || store.doc?.id !== page) return host('lanStop')
        start({ page, invite, blocked })
        active(session)
      } catch (e) {
        b.disabled = false
        body.append(el('p', 'alert', e.message))
      }
    })
    b.className = 'primary'
  }
}
