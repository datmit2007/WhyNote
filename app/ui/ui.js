import { icons } from './icons.js'
export const $ = (id) => document.getElementById(id)
export const el = (tag, cls = '', text = '') =>
  Object.assign(document.createElement(tag), { className: cls, textContent: text })
export function icon(name, size = 18) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.78,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }))
    node.setAttribute(k, v)
  if (!icons[name]) throw Error(name)
  node.innerHTML = icons[name]
  return node
}
export function button(parent, title, name, fn, size = 17) {
  const b = el('button')
  if (window.webkit?.messageHandlers?.macNotebook) title = title.replaceAll('Ctrl+', '⌘')
  b.setAttribute('aria-label', title)
  if (name) {
    b.dataset.tip = title
    b.append(icon(name, size))
  } else b.textContent = title
  b.onclick = fn
  parent.append(b)
  return b
}
const macHost = window.webkit?.messageHandlers?.macNotebook
const appleHost = macHost || window.webkit?.messageHandlers?.notebook
export const isMac = Boolean(macHost)
export const isIPad = Boolean(appleHost && !isMac)
if (isMac) document.body.classList.add('mac')
if (isIPad) {
  // Keep WebKit's smart zoom from magnifying the toolbar along with the paper.
  document.querySelector('meta[name="viewport"]').content += ', maximum-scale=1, user-scalable=no'
  const style = document.createElement('link')
  style.rel = 'stylesheet'
  style.href = 'ipad.css'
  document.head.append(style)
}
const requests = new Map()
let seq = 0
export function host(op, args = {}) {
  if (appleHost) {
    return appleHost.postMessage({ op, ...args }).then((result) => {
      // WebKit can share an empty NSArray between pages, folders and preferences.
      // Restore separate mutable lists before the editor creates its first notebook.
      return op === 'list' ? JSON.parse(JSON.stringify(result)) : result
    })
  }
  return new Promise((resolve, reject) => {
    requests.set(++seq, { resolve, reject })
    window.chrome.webview.postMessage({ op, seq, ...args })
  })
}
window.chrome?.webview?.addEventListener('message', ({ data }) => {
  if (data.event === 'openPage') {
    window.dispatchEvent(new Event('openPage'))
    return
  }
  if (data.event === 'flush') {
    window.dispatchEvent(new Event('flush'))
    return
  }
  const req = requests.get(data.seq)
  if (req) {
    requests.delete(data.seq)
    if (data.error) req.reject(Error(data.error))
    else req.resolve(data.result)
  }
})
let toastTimer
export function toast(text, label, action) {
  const t = $('toast')
  t.textContent = text
  t.hidden = false
  if (action)
    button(t, label, null, () => {
      t.hidden = true
      action()
    })
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (t.hidden = true), action ? 7000 : 3600)
}
window.addEventListener('unhandledrejection', (e) => toast(e.reason.message))

// A single tooltip for the whole interface, including controls inside a modal.
const tip = el('div')
tip.id = 'tip'
tip.hidden = true
tip.setAttribute('role', 'tooltip')
let tipTimer, tipOwner
function dismissTip() {
  clearTimeout(tipTimer)
  tip.hidden = true
  tipOwner = null
}
function requestTip(e) {
  const b = e.target.closest('[data-tip]')
  if (!b || e.buttons || e.pointerType === 'touch' || b === tipOwner || b.disabled) return
  dismissTip()
  tipOwner = b
  tipTimer = setTimeout(
    () => {
      if (!b.isConnected || !b.dataset.tip || (b.classList.contains('drop') && !$('popup').hidden))
        return
      const r = b.getBoundingClientRect()
      if (!r.width || !r.height) return
      tip.textContent = b.dataset.tip
      ;($('dialog').open ? $('dialog') : document.body).append(tip)
      tip.hidden = false
      const w = tip.offsetWidth,
        h = tip.offsetHeight
      let side = 'bottom',
        x = (r.left + r.right - w) / 2,
        y = r.bottom + 8
      if (b.closest('#rail')) {
        side = 'right'
        x = r.right + 10
        y = (r.top + r.bottom - h) / 2
      } else if (y + h > innerHeight - 6) {
        side = 'top'
        y = r.top - h - 8
      }
      tip.dataset.side = side
      const left = Math.max(6, Math.min(innerWidth - w - 6, x))
      tip.style.left = left + 'px'
      tip.style.top = Math.max(6, Math.min(innerHeight - h - 6, y)) + 'px'
      tip.style.setProperty(
        '--pointer',
        Math.max(9, Math.min(w - 9, (r.left + r.right) / 2 - left)) + 'px'
      )
    },
    e.type === 'focusin' ? 500 : 400
  )
}
document.addEventListener('pointerover', requestTip)
document.addEventListener('pointerout', (e) => {
  if (tipOwner && !tipOwner.contains(e.relatedTarget)) dismissTip()
})
document.addEventListener('focusin', (e) => {
  if (e.target.matches(':focus-visible')) requestTip(e)
})
for (const name of ['pointerdown', 'keydown', 'focusout', 'scroll', 'resize', 'blur'])
  window.addEventListener(name, dismissTip, true)
const pop = $('popup')
let owner, timer
export function hide() {
  clearTimeout(timer)
  const editingColor = pop.contains(document.activeElement) && pop.querySelector('.colorMenu')
  if (editingColor) $('inlineText')?.focus({ preventScroll: true })
  owner?.removeAttribute('aria-expanded')
  pop.hidden = true
  owner = null
  pop.replaceChildren()
}
function later() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    if (!pop.querySelector('input:focus')) hide()
  }, 240)
}
pop.onpointerenter = () => clearTimeout(timer)
pop.onpointerleave = (e) => {
  if (e.pointerType === 'mouse' && !pop.querySelector('.wifiCard') && !pop.contains(document.activeElement)) later()
}
// Dismiss before WebKit dispatches to touch navigation or the ink handler.
// Suppress the whole contact (including a compatibility click), never the next one.
const dismissed = new Set()
let dismissClick
function dismissWifi(e) {
  const id = e.pointerId
  if (e.type === 'pointerdown') {
    dismissClick = null
    dismissed.delete(id)
    if (pop.contains(e.target) || (owner !== $('tree') && owner?.contains(e.target))) return
    const consume = !pop.hidden && pop.querySelector('.wifiCard') && $('viewport').contains(e.target)
    hide()
    if (!consume) return
    dismissed.add(id)
  } else if (e.type === 'click') {
    if (!dismissClick || !e.detail || !$('viewport').contains(e.target)) return
    dismissClick = null
  } else {
    if (!dismissed.has(id)) return
    if (e.type !== 'pointermove') {
      dismissed.delete(id)
      dismissClick = e.type === 'pointerup'
    }
  }
  if (e.cancelable) e.preventDefault()
  e.stopImmediatePropagation()
}
for (const type of ['pointerdown','pointermove','pointerup','pointercancel','click'])
  window.addEventListener(type, dismissWifi, { capture: true, passive: false })
window.addEventListener('blur', () => { dismissed.clear(); dismissClick = null })
// The iPad keyboard resizes the entire web view when a colour field
// receives focus. Keep the editor and its draft alive through that resize.
export function fitPalette() {
  if (!isIPad || pop.hidden || !pop.querySelector('.colorMenu .colorField')) return false
  const r = owner.getBoundingClientRect()
  pop.style.top = Math.max(5, Math.min(innerHeight - pop.offsetHeight - 5, r.bottom + 4)) + 'px'
  pop.style.left = Math.max(5, Math.min(innerWidth - pop.offsetWidth - 6, r.left + (r.width - pop.offsetWidth) / 2)) + 'px'
  const input = pop.querySelector('input')
  if (input) input.scrollIntoView({ block: 'nearest' })
  return true
}
window.addEventListener('resize', () => { if (!fitPalette()) hide() })
export function popup(b, fill, pos) {
  hide()
  owner = b
  b.setAttribute('aria-expanded', 'true')
  pop.hidden = false
  fill(pop)
  pop.scrollTop = 0
  const r = b.getBoundingClientRect(),
    x = pos?.x ?? r.left + (r.width - pop.offsetWidth) / 2,
    y = pos?.y ?? r.bottom + 4
  pop.style.left = Math.max(5, Math.min(innerWidth - pop.offsetWidth - 6, x)) + 'px'
  pop.style.top = Math.max(5, Math.min(innerHeight - pop.offsetHeight - 5, y)) + 'px'
}
export function hover(b, fill) {
  b.classList.add('drop')
  b.onpointerenter = (e) => {
    if (e.pointerType !== 'mouse' || e.buttons) return
    if (!pop.hidden && pop.querySelector('input:focus, .wifiCard')) return
    if (!pop.hidden && owner === b) {
      clearTimeout(timer)
      return
    }
    hide()
    timer = setTimeout(() => popup(b, fill), 160)
  }
  b.onpointerleave = () => {
    if (pop.querySelector('input:focus')) return
    if (owner === b) later()
    else if (!owner) clearTimeout(timer)
  }
}
export function options(parent, items) {
  for (const item of items) {
    if (!item) {
      parent.append(el('hr'))
      continue
    }
    const [label, fn, symbol, selected, hint] = item
    const b = button(parent, label, null, () => {
      hide()
      fn()
    })
    b.replaceChildren()
    if (symbol) b.append(icon(symbol, 16))
    b.append(el('span', '', label))
    if (hint) b.append(el('kbd', '', hint))
    if (selected) b.append(icon('Check', 14))
  }
}
export function menu(b, items, pos) {
  popup(b, (p) => options(p, items), pos)
}
export function modal(title, wide = false) {
  hide()
  const d = $('dialog'),
    h = $('dialogTop'),
    body = $('dialogBody'),
    f = $('buttons')
  d.className = wide ? 'wide' : ''
  d.setAttribute('aria-label', title)
  d.onclose = null
  d.oncancel = null
  d.onkeydown = null
  body.replaceChildren()
  h.replaceChildren(el('span', '', title), el('i'))
  f.replaceChildren()
  const close = () => d.close()
  button(h, 'Close', 'X', close)
  if (!d.open) d.showModal()
  function submit(label, fn, danger = false) {
    const message = el('span', 'alert')
    f.append(message)
    const cancel = button(f, 'Cancel', null, close)
    const ok = button(f, label, null, async () => {
      if (ok.disabled) return
      message.textContent = ''
      const lock = (value) => {
        ok.disabled = cancel.disabled = h.lastChild.disabled = value
        d.oncancel = value ? (e) => e.preventDefault() : null
      }
      lock(true)
      try {
        await fn()
        close()
      } catch (e) {
        message.textContent = e.message
      } finally {
        lock(false)
      }
    })
    ok.className = danger ? 'danger' : 'primary'
    d.onkeydown = (e) => {
      if (e.key === 'Enter' && e.target.localName === 'input' && !e.isComposing) ok.click()
    }
    return ok
  }
  return { d, body, submit, close }
}
export function promptName(title, value, action, label = 'Create') {
  const { body, submit } = modal(title)
  const input = el('input')
  input.value = value
  input.maxLength = 90
  body.append(input)
  input.select()
  submit(label, () => {
    const name = input.value.trim()
    if (!name || /[\\/]/.test(name)) throw Error('Enter a valid name.')
    return action(name)
  })
}
export function choice(parent, label, hint) {
  const line = el('div', 'choice'),
    text = el('span', '', label)
  if (hint) text.append(el('small', '', hint))
  line.append(text)
  parent.append(line)
  return line
}
export function segments(parent, labels, current, fn) {
  const list = el('div', 'segments')
  parent.append(list)
  for (const [k, label] of Object.entries(labels)) {
    const b = button(list, label, null, () => {
      const last = list.querySelector('.sel')
      last?.classList.remove('sel')
      last?.setAttribute('aria-pressed', 'false')
      b.classList.add('sel')
      b.setAttribute('aria-pressed', 'true')
      fn(k)
    })
    b.classList.toggle('sel', k === String(current))
    b.setAttribute('aria-pressed', k === String(current))
  }
  return list
}
export function toggle(parent, on, fn) {
  const b = button(parent, '', null, () => {
    on = !on
    update()
    fn(on)
  })
  b.className = 'switch'
  b.setAttribute('role', 'switch')
  b.setAttribute('aria-label', parent.firstChild.firstChild.textContent)
  function update() {
    b.classList.toggle('on', on)
    b.setAttribute('aria-checked', on)
  }
  update()
}
