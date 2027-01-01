import { firstRule as RULE_START, ruling, align, visualLines, lineMetrics } from './ruled.js'
import { recognize, adjustShape, cutInk, strokeEraser, encircled } from './geometry.js'
import { $, el, button, segments, hide, toast, isIPad, isMac } from './ui.js'
import { touchNavigation } from './touch.js'
import { incomingSteps, receivedStrokes, rememberStrokes, toggleStroke } from './remoteUndo.js'
import { equal } from './sync.js'
import { stroke, steady } from './ink.js'
import { scrollbars } from './scrollbars.js'
import { doc, path, prefs, assets, dirty, remember, updateStatus } from './store.js'
export const HEAD = 104,
  W = 1086,
  LEFT = 41,
  WRITE = 1115.4
export const view = $('viewport'),
  canvas = $('canvas')
export let tool = isIPad ? 'pen' : 'select',
  scale = 1,
  selection = new Set()
let width = W,
  expanded = 0,
  height = 3400,
  act = null,
  undo = [],
  redo = [],
  hand = false
const nodes = new Map()
export const svg = (tag, attrs = {}) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, val] of Object.entries(attrs)) s.setAttribute(key, val)
  return s
}
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))
const round = (n) => Math.round(n * 10) / 10
const notify = () => window.dispatchEvent(new Event('tools'))
export const busy = () => !!act
let lightPaper = false
const rgb = (c) =>
  c
    .slice(1)
    .match(/../g)
    .map((n) => parseInt(n, 16))
const luma = ([r, g, b]) => r * 0.299 + g * 0.587 + b * 0.114
// Adapt only the display color. Never overwrite ink when changing modes.
export function inkColor(c, light = lightPaper) {
  const channels = rgb(c),
    value = luma(channels)
  if (light && value > 150) {
    const min = Math.min(...channels)
    return 'rgb(' + channels.map((n) => Math.round((n - min) * 0.72 + 28)).join(',') + ')'
  }
  if (!light && value < 72) {
    const shift = 220 - Math.max(...channels)
    return 'rgb(' + channels.map((n) => n + shift).join(',') + ')'
  }
  return c
}
export function art(o, white = false, files = assets, light = lightPaper) {
  const color =
    o.type === 'img' || o.type === 'mark' || o.fixedInk
      ? o.color
      : inkColor(o.color, white || light)
  if (o.type === 'img')
    return svg('image', {
      x: o.x,
      y: o.y,
      width: o.w,
      height: o.h,
      preserveAspectRatio: 'none',
      href: 'data:image/' + o.file.split('.').at(-1) + ';base64,' + files[o.file],
    })
  if (o.type === 'text') {
    const t = svg('text', {
      x: o.x,
      y: o.y + o.size,
      fill: color,
      'font-size': o.size,
      'font-family': 'Quattro, Segoe UI, sans-serif',
      'xml:space': 'preserve',
    })
    if (o.ruled) t.setAttribute('data-ruled', '')
    for (const [i, line] of visualLines(o).entries()) {
      const span = svg('tspan', {
        x: o.x,
        y: o.y + (o.ruled ? o.baseline : o.size) + i * (o.ruled ? o.step : o.size * 1.4),
      })
      span.textContent = line
      t.append(span)
    }
    return t
  }
  return svg('path', {
    transform: 'translate(' + o.x + ' ' + o.y + ')',
    d: o.d,
    fill: 'none',
    stroke: color,
    'stroke-width': o.size,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    opacity: o.type === 'mark' ? 0.39 : 1,
  })
}
// Preview paths never enter the item list, hit testing, export or undo.
const previews = new Map()
function clearPreview(slot) {
  const preview = previews.get(slot)
  if (preview) {
    clearTimeout(preview.timer)
    preview.restore?.()
    preview.node.remove()
    previews.delete(slot)
  }
}
// Temporary edits are visual only. A missing final packet restores the
// last saved ink, and a confirmed revision always replaces the preview.
function editPreview(slot, frame) {
  const { hide, show } = frame
  if (!Array.isArray(hide) || !Array.isArray(show) || hide.length + show.length > 2048) return
  const key = 'edit:' + slot
  clearPreview(key)
  const ids = new Set(hide)
  const hidden = []
  const attr = 'data-erasing-' + slot
  for (const [o, node] of nodes) if (ids.has(o.id) && o.d) {
    node.setAttribute(attr, '')
    hidden.push(node)
  }
  for (const [k, preview] of previews) if (ids.has(preview.id)) clearPreview(k)
  const node = svg('g', { 'pointer-events': 'none', 'aria-hidden': true })
  node.dataset.preview = slot
  const visible = new Set(doc.items.filter(o => !ids.has(o.id)).map(o => o.id))
  for (const item of show) if (item && !visible.has(item.id) && validInk(item)) node.append(art(item))
  canvas.append(node)
  previews.set(key, { node, slot, restore: () => hidden.forEach(n => n.removeAttribute(attr)),
    timer: setTimeout(() => clearPreview(key), 2400) })
}
function validInk({ id, type, size, color, d, x, y }) {
  return ['pen', 'mark', 'line'].includes(type) && typeof id === 'string' &&
    Number.isFinite(size) && size > 0 && size <= 240 && Number.isFinite(x) && Number.isFinite(y) &&
    /^#[0-9a-f]{6}$/i.test(color) && typeof d === 'string' && d.length <= 1048576 &&
    /^[MLCQAZHVSTmlcqazhvst0-9eE., +\-]+$/.test(d)
}
window.addEventListener('remoteInk', ({ detail: { slot, frame } }) => {
  if (!frame || frame.page !== doc?.id) {
    for (const [key, item] of previews) if (item.slot === slot) clearPreview(key)
    return
  }
  const { id, type, size, color, d, x, y, fixedInk } = frame
  const cursor = 'hover:' + slot
  if (type !== 'hover' || !frame.visible) clearPreview(cursor)
  if (type === 'hover') {
    if (!frame.visible || !Number.isFinite(x) || !Number.isFinite(y)) return
    let p = previews.get(cursor)
    if (!p) {
      const node = svg('circle', { fill: '#fff', stroke: '#222', 'pointer-events': 'none', 'aria-hidden': true })
      node.dataset.preview = slot
      canvas.append(node)
      p = { node, slot }
      previews.set(cursor, p)
    }
    p.node.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + 1 / scale + ')')
    p.node.setAttribute('r', 4.5)
    clearTimeout(p.timer)
    p.timer = setTimeout(() => clearPreview(cursor), 1450)
    return
  }
  if (type === 'edit') return editPreview(slot, frame)
  if (!validInk(frame)) return
  const key = slot + ':' + id
  let preview = previews.get(key)
  if (!preview?.node.isConnected) {
    clearPreview(key)
    if (previews.size >= 32) clearPreview(previews.keys().next().value)
    if (doc.items.some(o => o.id === id)) return
    const node = art({ id, type, size, color, fixedInk, x, y, d })
    node.style.pointerEvents = 'none'
    node.dataset.preview = slot
    canvas.append(node)
    preview = { node, id, slot }
    previews.set(key, preview)
  } else {
    preview.node.setAttribute('d', d)
    preview.node.setAttribute('transform', 'translate(' + x + ' ' + y + ')')
  }
  clearTimeout(preview.timer)
  preview.timer = setTimeout(() => clearPreview(key), 2400)
})
function previewEdit(hide, show = []) {
  const detail = { type: 'edit', page: doc.id, hide, show }
  window.dispatchEvent(new CustomEvent('inkPreview', { detail }))
}
function erasePreview(a) {
  if (a.cut && !a.eraseFrame) {
    a.eraseFrame = requestAnimationFrame(() => { a.eraseFrame = null; sendErase(a) })
  } else if (!a.cut) sendErase(a)
}
function sendErase(a) {
  if (a.cut) {
    if (a.cut.cuts.size) previewEdit([...a.cut.cuts.keys()].map(o => o.id), [...a.cut.cuts.values()].flat())
  } else if (a.erased.size !== (a.count || 0)) {
    a.count = a.erased.size
    previewEdit([...a.erased].map(o => o.id))
  }
}
function broadcast(a) {
  const { id, color, size, type, fixedInk } = a.o
  const d = a.node.getAttribute('d')
  if (d.length > 1048576) return
  const detail = { page: doc.id, id, color, size, type, fixedInk, d, x: a.shape?.x || 0, y: a.shape?.y || 0 }
  window.dispatchEvent(new CustomEvent('inkPreview', { detail }))
}
// Quantize shared edges only at display time. Do not change the saved geometry.
function imagePixels(node, o) {
  if (!doc.items.some(other => other !== o && other.type === 'img' && (
    (Math.min(o.x+o.w,other.x+other.w) > Math.max(o.x,other.x) &&
      Math.min(Math.abs(o.y+o.h-other.y), Math.abs(other.y+other.h-o.y)) < .001) ||
    (Math.min(o.y+o.h,other.y+other.h) > Math.max(o.y,other.y) &&
      Math.min(Math.abs(o.x+o.w-other.x), Math.abs(other.x+other.w-o.x)) < .001)))) return
  const unit = devicePixelRatio * scale
  const pixel = n => Math.round(n * unit) / unit
  const x = pixel(o.x), y = pixel(o.y + HEAD) - HEAD
  node.setAttribute('x', x)
  node.setAttribute('y', y)
  node.setAttribute('width', Math.max(1/unit, pixel(o.x + o.w) - x))
  node.setAttribute('height', Math.max(1/unit, pixel(o.y + o.h + HEAD) - HEAD - y))
}
function drawObject(o) {
  for (const [slot, preview] of previews) if (preview.id === o.id) clearPreview(slot)
  const node = art(o)
  if (o.type === 'img') imagePixels(node, o)
  node.obj = o
  node.dataset.ink = ''
  nodes.set(o, node)
  canvas.append(node)
}
const setTracks = scrollbars(view, panTo, isIPad)
let rightmost = 0,
  lowest = 0
export function pageBounds(items) {
  let rightmost = 0, lowest = 0
  for (const o of items) {
    const extra = o.type === 'img' ? 0 : o.size / 2
    rightmost = Math.max(rightmost, o.x + o.w + extra)
    lowest = Math.max(lowest, o.y + o.h + extra)
  }
  return { rightmost, lowest }
}
function measure() {
  const bounds = pageBounds(doc.items)
  rightmost = bounds.rightmost
  lowest = bounds.lowest
}
function tracks(reset = false) {
  setTracks(
    rightmost ? Math.ceil((rightmost + 26) * scale) : 0,
    lowest ? Math.ceil((HEAD + lowest + 42) * scale) : 0,
    reset
  )
}
function changed() {
  measure()
  tracks()
  $('objectCount').textContent = doc.items.length + (doc.items.length === 1 ? ' object' : ' objects')
  notify()
}
function redraw() {
  for (const key of previews.keys()) clearPreview(key)
  canvas.replaceChildren()
  nodes.clear()
  for (const o of doc.items) drawObject(o)
  showSelection()
  changed()
}
export function extent() {
  return lowest
}
export const lightSheet = paper => luma(rgb(paper.paper)) > 150
export function sheetStyle(p = doc.paper) {
  const theme = getComputedStyle(document.body)
  // Legacy custom colors are preserved.
  const followTheme =
    p.followTheme ?? (p.paper === '#201f1e' && p.rule === '#1b4059' && p.edge === '#95343b')
  if (!followTheme) return { ...p, followTheme }
  const css = (key) => theme.getPropertyValue(key).trim()
  return { ...p, followTheme, paper: css('--bg'), rule: css('--ruling'), edge: css('--margin') }
}
export function paperStyle() {
  const paper = $('paper'),
    p = sheetStyle()
  const light = lightSheet(p)
  if (light !== lightPaper) {
    lightPaper = light
    for (const [o, node] of nodes) {
      if (o.type !== 'img' && o.type !== 'mark' && !o.fixedInk)
        node.setAttribute(o.type === 'text' ? 'fill' : 'stroke', inkColor(o.color))
    }
    notify()
  }
  view.style.setProperty('--sheet', p.paper)
  view.style.setProperty('--page-fg', p.followTheme ? 'var(--fg)' : light ? '#202020' : '#eeeeee')
  for (const k of ['rule', 'edge']) paper.style.setProperty('--' + k, p[k])
  renderRuling()
  paper.style.setProperty('--write', WRITE + 'px')
  paper.dataset.pattern = p.pattern
  paper.classList.toggle('noGuide', !prefs.showGuide)
}
export function contentWidth(right = rightmost) {
  return Math.max(W, Math.ceil(right + 30))
}
// Repeated CSS background tiles round their height independently in WebKit.
// Draw every rule in the same SVG coordinate system as the pen and text.
const guides = svg('svg', { id: 'ruling', 'aria-hidden': 'true', preserveAspectRatio: 'none' })
canvas.before(guides)
function renderRuling() {
  if (!canvas.hasAttribute('viewBox')) return
  const { pattern } = doc.paper
  const box = canvas.viewBox.baseVal
  const { start, step } = ruling(doc.paper)
  const key = [pattern, step, scale, box.width, box.height].join('/')
  if (guides.dataset.layout === key) return
  guides.dataset.layout = key
  guides.replaceChildren()
  if (pattern === 'blank') return
  for (const key of ['width', 'height', 'viewBox'])
    guides.setAttribute(key, canvas.getAttribute(key))
  const dots = pattern === 'dots'
  let d = ''
  for (let y = start; y <= box.height; y += step)
    d += 'M' + (dots ? step / 2 : 0) + ' ' + y + 'H' + box.width
  if (pattern === 'grid')
    for (let x = 11; x <= box.width; x += step) d += 'M' + x + ' 0V' + box.height
  guides.append(svg('path', {
    d, fill: 'none', stroke: 'var(--rule)', 'stroke-width': (dots ? 2.5 : 1) / scale,
    ...(dots ? { 'stroke-linecap': 'round', 'stroke-dasharray': '0.001 ' + (step - 0.001) } : {}),
  }))
}
function dimensions() {
  const px = Math.max(view.clientWidth, Math.ceil(scale * expanded))
  width = px / scale
  const py = Math.ceil(height * scale)
  eraseCursor()
  view.style.setProperty('--scale', scale)
  view.style.setProperty('--head', HEAD * scale + 'px')
  view.style.setProperty('--titleWidth', Math.max(285, view.clientWidth / scale - 80) + 'px')
  $('bounds').style.width = px + 'px'
  $('bounds').style.height = py + HEAD * scale + 'px'
  for (const [item, node] of nodes) if (item.type === 'img') imagePixels(node, item)
  canvas.setAttribute('viewBox', '0 0 ' + width + ' ' + py / scale)
  canvas.setAttribute('width', px)
  canvas.setAttribute('height', py)
  renderRuling()
  tracks()
}
function grow(x, y) {
  if (x < width - 1 && y < height - 300) return
  if (x >= width - 1) expanded = Math.ceil(x + Math.max(500, (view.clientWidth * 0.6) / scale))
  if (y >= height - 300) height = y + 1800
  dimensions()
}
function panTo(left, top) {
  const right = (left + view.clientWidth) / scale,
    bottom = (top + view.clientHeight) / scale - HEAD
  if (right > width + 0.01 || bottom > height - 250) grow(right > width + 0.01 ? right : 0, bottom)
  view.scrollTo(left, top)
}
// Keep both writing edges in shared document units. Only the portrait
// iPad zoom label uses the symmetric writing area as its 100% reference.
function zoomBase() {
  return isIPad && innerHeight > innerWidth && view.clientWidth
    ? view.clientWidth / (2 * LEFT + WRITE)
    : 1
}
export function layout(zoom = prefs.zoom, cy = 0, cx = 0, target = null) {
  stopWheel()
  if (!target) resetTouch?.()
  if (!doc || !view.clientWidth) return
  $('inlineText')?.finishEdit()
  const y = (view.scrollTop + cy) / scale,
    x = (view.scrollLeft + cx) / scale
  const fit = zoom === 'fit',
    span = contentWidth(),
    centerGuides = isIPad && innerHeight > innerWidth && zoom === '100%'
  prefs.zoom = zoom
  scale = fit ? view.clientWidth / span : zoomBase() * parseFloat(zoom) / 100
  if (!Number.isFinite(scale) || scale <= 0) scale = 1
  $('zoom').textContent = fit ? 'Fit content' : zoom
  $('zoom').setAttribute('aria-label', 'Zoom · ' + $('zoom').textContent)
  height = Math.max(height, y + view.clientHeight / scale + 800)
  expanded = fit ? 0 : Math.max(rightmost ? rightmost + 30 : 0, view.scrollLeft > 0 ? expanded : 0)
  dimensions()
  if (target) panTo(centerGuides ? 0 : target.left, target.top)
  else panTo(fit || centerGuides ? 0 : Math.max(0, x * scale - cx), y * scale - cy)
  if (selection.size) showSelection()
  remember()
}
export function headingParts(createdAt = doc.createdAt) {
  if (!createdAt) return []
  const time = new Date(createdAt)
  return [
    time.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }),
    time.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
  ]
}
export function redrawRemote(before) {
  if (isIPad) {
    undo = receivedStrokes(doc)
  } else {
    undo = undo.concat(incomingSteps(before, doc)).slice(-80)
  }
  rememberStrokes(doc.id, undo)
  redo = []
  // Ordinary live ink only appends layers. Preserve existing image and
  // text nodes, and keep a teacher's selection when its objects are intact.
  if (doc.items.length > before.items.length && equal(doc.paper, before.paper) &&
      before.items.every((item, index) => equal(item, doc.items[index]))) {
    const added = doc.items.slice(before.items.length)
    doc.items = before.items.concat(added)
    for (const item of added) drawObject(item)
    showSelection()
    changed()
  } else if (equal(doc.paper, before.paper)) {
    // An erasure or undo must not decode every image on the page again.
    // Reuse unchanged layers and insert only changed pieces in document order.
    selection.clear()
    const prior = new Map(before.items.map(o => [o.id, o]))
    const keep = new Set()
    doc.items = doc.items.map(item => {
      const old = prior.get(item.id)
      if (!old || !nodes.has(old) || !equal(old, item)) return item
      keep.add(old)
      return old
    })
    for (const [key, preview] of previews) if (preview.restore) clearPreview(key)
    for (const [o, node] of nodes) if (!keep.has(o)) {
      node.remove()
      nodes.delete(o)
    }
    let anchor = null
    for (let i = doc.items.length - 1; i >= 0; i--) {
      const item = doc.items[i]
      if (!nodes.has(item)) drawObject(item)
      const node = nodes.get(item)
      if (node.nextSibling !== anchor) canvas.insertBefore(node, anchor)
      anchor = node
    }
    for (const preview of previews.values()) canvas.append(preview.node)
    showSelection()
    changed()
  } else {
    selection.clear()
    paperStyle()
    redraw()
  }
  grow(0, extent())
}
export function reset() {
  stopWheel()
  resetTouch?.()
  selection.clear()
  choose(tool)
  undo = receivedStrokes(doc)
  redo = []
  const y = Number(prefs.positions[path]) || 0,
    x = Number(prefs.horizontal[path]) || 0
  view.scrollTop = view.scrollLeft = 0
  $('created').dateTime = doc.createdAt || ''
  $('created').replaceChildren(...headingParts().map((label) => el('span', '', label)))
  expanded = 0
  paperStyle()
  redraw()
  height = Math.max(3400, extent() + 1700, y + 2000)
  layout()
  panTo(prefs.zoom === 'fit' || (isIPad && innerHeight > innerWidth && prefs.zoom === '100%') ? 0 : x * scale, y * scale)
  tracks(true)
}
let observedWidth = 0
new ResizeObserver(() => {
  if (observedWidth !== view.clientWidth) {
    observedWidth = view.clientWidth
    layout()
  } else if (doc) {
    // When the horizontal scrollbar appears, keep the current pan and scale.
    const bottom = (view.scrollTop + view.clientHeight) / scale
    if (bottom > height - 300) grow(0, bottom)
  }
}).observe(view)
view.onscroll = () => {
  if (tool === 'lasso' || tool === 'select') positionBar()
  if (!doc) return
  if (view.scrollTop + view.clientHeight > height * scale - 500) {
    height += 2400
    dimensions()
  }
  prefs.positions[path] = Math.round(view.scrollTop / scale)
  prefs.horizontal[path] = Math.round(view.scrollLeft / scale)
  remember()
}
// Keep a single target even during a burst of wheel events. A reversal
// discards the outstanding distance on that axis.
let wheelFrame, wheelX, wheelY, wheelEnd
function stopWheel() {
  cancelAnimationFrame(wheelFrame)
  wheelFrame = null
}
view.addEventListener('pointerdown', stopWheel, true)
function scrollWheel(dx, dy, mode) {
  const x = view.scrollLeft, y = view.scrollTop
  const direct = isIPad || matchMedia('(prefers-reduced-motion: reduce)').matches ||
    (!mode && !wheelFrame && Math.max(Math.abs(dx), Math.abs(dy)) < 35)
  if (direct) {
    stopWheel()
    panTo(Math.max(0, x + dx), Math.max(0, y + dy))
    return
  }
  const target = (current, previous, delta) =>
    Math.max(0, (wheelFrame && (previous - current) * delta >= 0 ? previous : current) + delta)
  wheelEnd = performance.now() + 90
  if (dx) wheelX = target(x, wheelX, dx)
  else if (!wheelFrame) wheelX = null
  if (dy) wheelY = target(y, wheelY, dy)
  else if (!wheelFrame) wheelY = null
  if (wheelFrame) return
  let last = performance.now()
  function tick(now) {
    const remainingX = (wheelX ?? view.scrollLeft) - view.scrollLeft
    const remainingY = (wheelY ?? view.scrollTop) - view.scrollTop
    const fraction = 1 - (Math.max(0, wheelEnd - now) / Math.max(1, wheelEnd - last)) ** 3
    last = now
    if (now >= wheelEnd || Math.max(Math.abs(remainingX), Math.abs(remainingY)) < 2) {
      panTo(wheelX ?? view.scrollLeft, wheelY ?? view.scrollTop)
      wheelFrame = null
      return
    }
    const advance = d => Math.sign(d) * Math.min(Math.abs(d), Math.max(1, Math.abs(d) * fraction))
    const x = view.scrollLeft, y = view.scrollTop
    panTo(x + advance(remainingX), y + advance(remainingY))
    wheelFrame = x === view.scrollLeft && y === view.scrollTop ? null : requestAnimationFrame(tick)
  }
  wheelFrame = requestAnimationFrame(tick)
}
view.onwheel = (e) => {
  if (!doc) return
  if (!e.ctrlKey) {
    // Route wheel events over the editor and SVG to the same growing viewport.
    e.preventDefault()
    const factor = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? view.clientHeight : 1
    const dx = e.shiftKey ? e.deltaX || e.deltaY : e.deltaX
    const dy = e.shiftKey ? 0 : e.deltaY
    scrollWheel(dx * factor, dy * factor, e.deltaMode)
    return
  }
  e.preventDefault()
  if (act) return
  const r = view.getBoundingClientRect()
  layout(
    clamp(Math.round(scale / zoomBase() * 20) * 5 + (e.deltaY > 0 ? -5 : 5), 25, 250) + '%',
    e.clientY - r.top,
    e.clientX - r.left
  )
}
if (isMac) {
  let initial
  view.addEventListener('gesturestart', e => { e.preventDefault(); initial = scale })
  view.addEventListener('gesturechange', e => {
    e.preventDefault()
    if (!act && initial) {
      const box = view.getBoundingClientRect()
      layout(clamp(Math.round(initial * e.scale * 100), 25, 250) + '%', e.clientY - box.top, e.clientX - box.left)
    }
  })
}
function eraseCursor() {
  if (tool !== 'erase') return
  const r = prefs.eraser === 'stroke' ? 4 : Math.max(2, Math.round((scale * prefs.eraseWidth) / 2)),
    c = r + 2,
    n = c * 2
  const art =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    n +
    '" height="' +
    n +
    '"><circle cx="' +
    c +
    '" cy="' +
    c +
    '" r="' +
    r +
    '" fill="white" fill-opacity=".14" stroke="black" stroke-width="3"/><circle cx="' +
    c +
    '" cy="' +
    c +
    '" r="' +
    r +
    '" fill="none" stroke="white"/></svg>'
  canvas.style.cursor =
    'url("data:image/svg+xml,' + encodeURIComponent(art) + '") ' + c + ' ' + c + ', crosshair'
}
let beforeEraser = 'pen'
if (isIPad) {
  window.addEventListener('pencilDoubleTap', () => {
    if (act || !doc || view.inert || $('dialog').open ||
        document.activeElement?.matches('input, textarea, [contenteditable]')) return
    hide()
    choose(tool === 'erase' ? beforeEraser : 'erase')
  })
}
export function choose(t) {
  if (act) return
  if (t === 'erase' && tool !== 'erase') beforeEraser = tool
  tool = t
  canvas.dataset.tool = t
  canvas.style.cursor =
    t === 'hand'
      ? 'grab'
      : t === 'select'
        ? 'default'
        : t === 'text' || t === 'ruled'
          ? 'text'
          : 'crosshair'
  eraseCursor()
  if (tool !== 'select') selection.clear()
  showSelection()
  notify()
}
export const canUndo = () => undo.length > 0,
  canRedo = () => redo.length > 0
export function setRuling(k, value, defaults) {
  const next = { ...doc.paper, ...defaults, [k]: value }
  if (equal(doc.paper, next)) return
  undo.push({ items: doc.items, paper: { ...doc.paper } })
  if (undo.length > 80) undo.shift()
  rememberStrokes(doc.id, undo)
  redo = []
  doc.paper = next
  if (['pattern', 'gap', 'realign'].includes(k) && doc.paper.realign !== false) doc.items = doc.items.map((o) => (o.ruled ? align(o, doc.paper) : o))
  selection.clear()
  paperStyle()
  redraw()
  grow(0, extent())
  dirty()
}
function commit(items, increment = false) {
  if (increment) items.at(-1).id ||= crypto.randomUUID()
  else for (const item of items) item.id ||= crypto.randomUUID()
  undo.push(increment ? { stroke: items.at(-1), index: items.length - 1 } : doc.items)
  if (undo.length > 80) undo.shift()
  rememberStrokes(doc.id, undo)
  redo = []
  doc.items = items
  if (increment) {
    drawObject(items.at(-1))
    changed()
  } else redraw()
  dirty()
}
export function step(back) {
  if (act) return
  const a = back ? undo : redo
  if (!a.length) return
  const previous = doc.items
  const entry = a.pop(),
    stack = back ? redo : undo
  if (entry.stroke) {
    if (back && doc.items[entry.index]?.id !== entry.stroke.id)
      entry.index = doc.items.findIndex(o => o.id === entry.stroke.id)
    doc.items = toggleStroke(doc.items, entry, back)
    stack.push(entry)
  } else if (Array.isArray(entry)) {
    stack.push(doc.items)
    doc.items = entry
  } else {
    stack.push({ items: doc.items, paper: { ...doc.paper } })
    doc.items = entry.items
    doc.paper = entry.paper
    paperStyle()
  }
  const old = new Map(previous.map(o => [o.id, o]))
  const next = new Map(doc.items.map(o => [o.id, o]))
  const hide = previous.filter(o => o.d && next.get(o.id) !== o).map(o => o.id)
  const show = doc.items.filter(o => o.d && old.get(o.id) !== o)
  if (hide.length || show.length) {
    previewEdit(hide, show)
    window.dispatchEvent(new Event('inkLift'))
  }
  rememberStrokes(doc.id, undo)
  selection.clear()
  redraw()
  grow(0, extent())
  dirty()
}
export function removeSelection() {
  if (selection.size && !act) {
    let list = doc.items.filter((o) => !selection.has(o))
    selection.clear()
    commit(list)
  }
}
export function placeItems(items) {
  const bounds = rect(items)
  const left = view.scrollLeft / scale,
    top = view.scrollTop / scale - HEAD
  const right = left + view.clientWidth / scale,
    bottom = top + view.clientHeight / scale
  const offset = 18 / scale
  let x = bounds.x,
    y = bounds.y
  if (selection.size) {
    const prev = rect()
    if (Math.abs(prev.w - bounds.w) < 0.1 && Math.abs(prev.h - bounds.h) < 0.1) {
      x = prev.x + offset
      y = prev.y + offset
    }
  }
  if (x < left || x + bounds.w > right) x = left + LEFT
  if (y < top || y + bounds.h > bottom) y = Math.max(30, top + 36 / scale)
  const dx = x - bounds.x,
    dy = y - bounds.y
  const pasted = items.map((o) => ({ ...o, id: crypto.randomUUID(), x: o.x + dx, y: o.y + dy }))
  choose('select')
  selection = new Set(pasted)
  grow(x + bounds.w + 20, y + bounds.h + 20)
  commit([...doc.items, ...pasted])
  if ((HEAD + y) * scale > view.scrollTop + view.clientHeight - 40)
    panTo(view.scrollLeft, (HEAD + y) * scale - 40)
}
function rect(objects = selection) {
  const a = [...objects],
    x = Math.min(...a.map((o) => o.x)),
    y = Math.min(...a.map((o) => o.y))
  return {
    x,
    y,
    w: Math.max(...a.map((o) => o.x + o.w)) - x,
    h: Math.max(...a.map((o) => o.y + o.h)) - y,
  }
}
function clearHandles() {
  canvas.querySelectorAll('#outline,[data-grip]').forEach((n) => n.remove())
}
function outline(r, image = false) {
  const gap = (image ? 1 : 4) / scale
  canvas.append(
    svg('rect', {
      id: 'outline',
      x: r.x - gap,
      y: r.y - gap,
      width: r.w + 2 * gap,
      height: r.h + 2 * gap,
      stroke: 'var(--selection, var(--accent))',
      'stroke-width': 1.45 / scale,
      'stroke-dasharray': image ? 'none' : '6 4',
      fill: image ? 'none' : 'color-mix(in srgb, var(--selection,var(--accent)) 7%, transparent)',
      'pointer-events': 'none',
    })
  )
}
// Keep the group intact. Its horizontal target is defined by the page,
// independent of the viewport, guide visibility and zoom.
export function centerSelection() {
  if (act || !selection.size || !['lasso', 'select'].includes(tool)) return
  const r = rect()
  const x = LEFT + (WRITE - r.w) / 2
  if (x < 0 || Math.abs(x - r.x) < 0.01) return
  const moved = new Set()
  const items = doc.items.map(o => {
    if (!selection.has(o)) return o
    const next = { ...o, x: x + (o.x - r.x) }
    moved.add(next)
    return next
  })
  selection = moved
  grow(x + r.w + 12, r.y + r.h)
  commit(items)
  const mid = (LEFT + WRITE / 2) * scale
  if (mid < view.scrollLeft || mid > view.scrollLeft + view.clientWidth)
    panTo(Math.max(0, mid - view.clientWidth / 2), view.scrollTop)
}
const selectionBar = el('div', 'selectionBar')
selectionBar.hidden = true
selectionBar.setAttribute('role', 'group')
selectionBar.setAttribute('aria-label', 'Selection actions')
$('workspace').append(selectionBar)
const centerButton = button(selectionBar, 'Center between guides', 'AlignCenter', centerSelection)
centerButton.append('Center')
button(selectionBar, 'Delete selection', 'Trash2', removeSelection).append('Delete')
function positionBar() {
  selectionBar.hidden = true
  if (!['lasso', 'select'].includes(tool) || !selection.size || act) return
  const r = rect(), bounds = view.getBoundingClientRect(), paper = canvas.getBoundingClientRect()
  const left = paper.left - bounds.left + r.x * scale, top = paper.top - bounds.top + r.y * scale
  const bottom = top + r.h * scale
  if (bottom < 0 || top > bounds.height || left > bounds.width || left + r.w * scale < 0) return
  const offset = LEFT + (WRITE - r.w) / 2
  centerButton.disabled = offset < 0 || Math.abs(offset - r.x) < 0.01
  centerButton.dataset.tip = offset < 0 ? 'Selection is too wide' : 'Center between guides'
  selectionBar.hidden = false
  const w = selectionBar.offsetWidth, h = selectionBar.offsetHeight
  selectionBar.style.left = Math.max(6, Math.min(left + (r.w * scale - w) / 2, bounds.width - w - 10)) + 'px'
  selectionBar.style.top = (top >= h + 18 ? top - h - 12 : Math.max(6, Math.min(bottom + 12, bounds.height - h - 12))) + 'px'
}
function showSelection(preview) {
  if (preview) selectionBar.hidden = true
  else positionBar()
  clearHandles()
  if (!selection.size) return
  const obj = [...selection][0]
  const image = selection.size === 1 && obj.type === 'img'
  const r = preview || rect()
  outline(r, image)
  if (!image) return
  // Handles have the same hit area at every zoom.
  const hit = isIPad ? Math.max(10, Math.min(22, Math.min(r.w, r.h) * scale / 3)) : 10
  for (const [corner, id] of [
    ['nw', 'nwHandle'],
    ['ne', 'topHandle'],
    ['sw', 'swHandle'],
    ['se', 'handle'],
  ]) {
    const x = r.x + (corner[1] === 'e' ? r.w : 0),
      y = r.y + (corner[0] === 's' ? r.h : 0)
    const grip = svg('g', {
      id,
      'data-grip': corner,
      cursor: (corner === 'nw' || corner === 'se' ? 'nwse' : 'nesw') + '-resize',
      transform: 'translate(' + x + ' ' + y + ') scale(' + 1 / scale + ')',
    })
    grip.append(
      svg('rect', { x: -hit, y: -hit, width: hit * 2, height: hit * 2, fill: 'transparent' }),
      svg('rect', {
        x: -5,
        y: -5,
        width: 10,
        height: 10,
        rx: 2,
        stroke: 'var(--selection, var(--accent))',
        'stroke-width': 1.5,
        fill: 'var(--surface)',
      })
    )
    canvas.append(grip)
  }
}
// Distances are in page units. Keep the snap zone constant on screen.
function snapImage(left, right, skip) {
  const paper = $('paper')
  paper.classList.add('aligning')
  const dl = LEFT - left,
    dr = LEFT + WRITE - right
  const delta = Math.abs(dl) <= Math.abs(dr) ? dl : dr
  const hit = !skip && Math.abs(delta) * scale <= 10
  paper.classList.toggle('snapLeft', hit && Math.abs(dl - delta) < 0.1)
  paper.classList.toggle('snapRight', hit && Math.abs(dr - delta) < 0.1)
  return hit ? delta : 0
}

function joinImages(a, x, y) {
  let best = 7 / scale, snap
  for (const other of doc.items) {
    if (other.type !== 'img' || selection.has(other)) continue
    const right = other.x + other.w, bottom = other.y + other.h
    for (const edge of [bottom, other.y - a.r.h]) {
      if (edge >= 0 && Math.abs(y-edge) < best && x < right && x+a.r.w > other.x) {
        best = Math.abs(y-edge)
        snap = [Math.abs(x-other.x)*scale < 7 ? other.x : a.r.x+a.dx, edge]
      }
    }
    for (const edge of [right, other.x - a.r.w]) {
      if (edge >= 0 && Math.abs(x-edge) < best && y < bottom && y+a.r.h > other.y) {
        best = Math.abs(x-edge)
        snap = [edge, Math.abs(y-other.y)*scale < 7 ? other.y : y]
      }
    }
  }
  if (snap) {
    a.dx = snap[0] - a.r.x
    a.dy = snap[1] - a.r.y
    $('paper').classList.remove('snapRow')
  }
}
function snapRow(top, bottom, skip) {
  const paper = $('paper')
  paper.classList.remove('snapRow')
  const { pattern, gap } = doc.paper
  if (skip || (pattern !== 'lines' && pattern !== 'grid')) return null
  const step = pattern === 'grid' ? gap / 2 : gap
  let offset = null,
    guide
  for (const edge of [top, bottom]) {
    if (!Number.isFinite(edge)) continue
    const line = RULE_START + Math.round((edge - RULE_START) / step) * step
    const delta = line - edge
    if (line < 0 || Math.abs(delta) > Math.min(4 / scale, step * 0.1)) continue
    if (offset === null || Math.abs(delta) < Math.abs(offset)) {
      offset = delta
      guide = line
    }
  }
  if (offset !== null) {
    paper.style.setProperty('--snap-y', guide * scale + 'px')
    paper.classList.add('snapRow')
  }
  return offset
}
function resizeImage(a, dx, dy, skip) {
  const { obj: o, corner } = a,
    left = corner[1] === 'w',
    top = corner[0] === 'n'
  // Project pointer travel onto the diagonal. The opposite corner stays put.
  const u = left ? -dx : dx,
    v = top ? -dy : dy
  const factor = 1 + (u * o.w + v * o.h) / (o.w * o.w + o.h * o.h)
  const limit = Math.min(
    left ? 1 + o.x / o.w : Infinity,
    top ? 1 + o.y / o.h : Infinity,
    50000 / Math.max(o.w, o.h)
  )
  const proposed = o.w * factor
  const offset = snapImage(
    left ? o.x + o.w - proposed : Infinity,
    left ? Infinity : o.x + proposed,
    skip
  )
  // One scale factor preserves the aspect ratio. Give the side margins priority.
  const paper = $('paper')
  const sideHit = paper.classList.contains('snapLeft') || paper.classList.contains('snapRight')
  const row = snapRow(
    top ? o.y + o.h * (1 - factor) : Infinity,
    top ? Infinity : o.y + o.h * factor,
    skip || sideHit
  )
  const target =
    row === null ? factor + (left ? -offset : offset) / o.w : factor + (top ? -row : row) / o.h
  const f = clamp(target, Math.min(1, 32 / o.w), limit)
  if (f !== target) paper.classList.remove('snapRow', 'snapLeft', 'snapRight')
  const w = o.w * f,
    h = o.h * f,
    x = left ? Math.max(0, o.x + o.w - w) : o.x,
    y = top ? Math.max(0, o.y + o.h - h) : o.y
  a.next = { ...o, x, y, w, h }
  const node = nodes.get(o)
  for (const [k, value] of Object.entries({ x, y, width: w, height: h })) node.setAttribute(k, value)
  grow(x + w + 15, y + h)
  showSelection(a.next)
}

function toLocal(e) {
  const r = canvas.getBoundingClientRect()
  return [
    round(Math.max(0, (e.clientX - r.left) / scale)),
    round(Math.max(0, (e.clientY - r.top) / scale)),
  ]
}
if (isIPad) {
  let pending, scheduled
  window.whyNoteHover = (clientX, clientY, visible) => {
    pending = { clientX, clientY, visible }
    if (scheduled) return
    scheduled = requestAnimationFrame(() => {
      scheduled = null
      if (!doc || act) return
      const [x, y] = toLocal(pending)
      const visible = pending.visible && canvas.contains(document.elementFromPoint(pending.clientX, pending.clientY))
      const detail = { type: 'hover', page: doc.id, x, y, visible }
      window.dispatchEvent(new CustomEvent('inkPreview', { detail }))
    })
  }
}
function at(e) {
  return e.target.obj || e.target.parentElement?.obj
}
// WebKit may quantize PointerEvent coordinates. Match UIKit's coalesced
// subpixel samples to the active stroke by time and start location. Keep the
// pointer stream as a complete fallback when native data is late or absent.
let pencilBatch
function matchPencil(a) {
  if (!a?.pencilZoom || !pencilBatch || a.native) return
  const { points, started } = pencilBatch
  if (!points.length || Math.abs(started - a.started) > 95) return
  if (Math.hypot(points[0] - a.clientX, points[1] - a.clientY) > 3) return
  a.native = pencilBatch
}
if (isIPad) {
  window.whyNotePencil = (phase, points) => {
    if (phase === 'start') pencilBatch = { points: [], started: performance.now() }
    if (!pencilBatch) return
    pencilBatch.points.push(...points)
    if (phase === 'start') matchPencil(act)
    if (phase === 'end') {
      pencilBatch.done = true
      pencilBatch = null
    }
  }
}
function inkPoints(a) {
  if (!a.native) return a.points
  const { points, done } = a.native
  const ink = a.precise
  for (let i = a.consumed; i + 1 < points.length; i += 2) {
    const x = Math.max(0, (points[i] - a.origin.left) / a.pencilZoom)
    const y = Math.max(0, (points[i + 1] - a.origin.top) / a.pencilZoom)
    const prev = ink.at(-1)
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) * a.pencilZoom > 0.12) ink.push([x, y])
  }
  a.consumed = points.length
  if (ink.length < 2) return a.points
  const last = ink.at(-1), tip = a.points.at(-1)
  const gap = Math.hypot(last[0] - tip[0], last[1] - tip[1]) * a.pencilZoom
  if (gap <= 3) return done || gap < 1 ? ink : [...ink, tip]
  // On a fast lift WebKit may deliver pointerup before the last UIKit
  // batch. Keep the precise body and append just the missing pointer tail.
  if (!done) {
    for (let i = a.points.length - 2; i >= Math.max(0, a.points.length - 12); i--) {
      const p = a.points[i]
      if (Math.hypot(last[0] - p[0], last[1] - p[1]) * a.pencilZoom < 1)
        return ink.concat(a.points.slice(i + 1))
    }
  }
  return a.points
}
window.addEventListener('pageTop', () => {
  if (act || $('dialog').open) return
  stopWheel()
  resetTouch?.()
  view.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
})
let lastClick
const fixedPen = () => prefs.fixedInk ?? (prefs.pen !== '#f4eee5')
// Sample underlying media only. SVG ink and text do not affect contrast.
function penAt(x, y) {
  if (fixedPen()) return { color: prefs.pen, fixedInk: true }
  for (let i = doc.items.length - 1; i >= 0; i--) {
    const o = doc.items[i]
    if (o.type !== 'img' || x < o.x || y < o.y || x >= o.x + o.w || y >= o.y + o.h) continue
    try {
      const node = nodes.get(o)
      const sample = document.createElement('canvas')
      sample.width = sample.height = 1
      const ctx = sample.getContext('2d')
      ctx.drawImage(node, -(x-o.x), -(y-o.y), o.w, o.h)
      const pixel = ctx.getImageData(0, 0, 1, 1).data
      if (pixel[3] < 128) continue
      return { color: luma(pixel) > 150 ? '#212121' : '#f4eee5', fixedInk: true }
    } catch { continue }
  }
  return { color: '#f4eee5', fixedInk: false }
}
function down(e) {
  if (act || !doc || e.button === 2 || $('dialog').open) return
  if ($('inlineText')) {
    $('inlineText').finishEdit()
    return
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  hide()
  const [x, y] = toLocal(e),
    obj = at(e)
  if (e.pointerType === 'mouse' && e.button === 0) lastClick = { page: doc.id, x, y }
  let type = hand || (!isIPad && e.pointerType === 'touch') || e.button === 1 ? 'hand' : tool
  const corner = e.target.closest('[data-grip]')?.dataset.grip
  const direct = tool === 'hand' && obj && !hand && e.button === 0
  if (direct || (type !== 'hand' && corner)) type = 'select'
  if (type !== 'select' && type !== 'lasso' && type !== 'hand' && selection.size) {
    selection.clear()
    showSelection()
  }
  if (type === 'ruled') {
    e.preventDefault()
    const target = lineAt(y, obj)
    textInput(target.x, target.y, target.original, true, { x, y })
    return
  }
  if (type === 'text') {
    e.preventDefault()
    textInput(x, y, obj?.type === 'text' && !obj.ruled ? obj : null, false, { x, y })
    return
  }
  canvas.setPointerCapture(e.pointerId)
  act = { id: e.pointerId, type, x, y }
  if (type === 'hand') {
    Object.assign(act, { top: view.scrollTop, left: view.scrollLeft, cx: e.clientX, cy: e.clientY })
    return
  }
  if (type === 'erase') {
    if (prefs.eraser === 'partial') {
      act.cut = cutInk(doc.items, nodes, prefs.eraseWidth)
      act.cut.move(x, y)
      erasePreview(act)
      return
    }
    act.erased = new Set()
    act.erase = strokeEraser(doc.items, nodes, scale, act.erased)
    act.erase(x, y)
    erasePreview(act)
    return
  }
  selectionBar.hidden = true
  if (type === 'lasso') {
    const r = selection.size && rect()
    if (r && x >= r.x - 4 && x <= r.x + r.w + 4 && y >= r.y - 4 && y <= r.y + r.h + 4) {
      Object.assign(act, { type: 'move', r })
    } else {
      if (!e.shiftKey) selection.clear()
      showSelection()
      act.lasso = [[x, y]]
      act.hit = obj
      act.trace = svg('path', {
        id: 'lasso', stroke: 'var(--selection, var(--accent))', 'stroke-width': 1.4 / scale,
        'stroke-dasharray': 5 / scale + ' ' + 4 / scale, 'fill-rule': 'evenodd',
        fill: 'color-mix(in srgb, var(--accent) 8%, transparent)', 'pointer-events': 'none',
      })
      canvas.append(act.trace)
    }
    return
  }
  if (type === 'select') {
    const r = selection.size ? rect() : null
    if (corner) {
      act.corner = corner
      act.type = 'scale'
      act.obj = [...selection][0]
      return
    }
    if (obj && !selection.has(obj) && !direct) {
      act.hit = obj
      if (!e.shiftKey) selection.clear()
      showSelection()
      return
    }
    if (obj && !selection.has(obj)) {
      if (!e.shiftKey) selection.clear()
      selection.add(obj)
    } else if (!obj && (!r || x < r.x - 5 || x > r.x + r.w + 5 || y < r.y - 5 || y > r.y + r.h + 5))
      selection.clear()
    showSelection()
    if (selection.size) {
      act.type = 'move'
      act.r = rect()
    }
    return
  }
  if (e.shiftKey && type === 'pen') act.type = type = 'line'
  const o = {
    type,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    size: type === 'mark' ? prefs.marker : prefs.width,
    color: type === 'mark' ? prefs.mark : prefs.pen,
    d: 'M' + x + ' ' + y + 'l.1 .1',
  }
  if (type !== 'mark') Object.assign(o, penAt(x, y))
  o.id = crypto.randomUUID()
  act.o = o
  act.pencilZoom = isIPad && e.pointerType === 'pen' && type !== 'line' ? scale : 0
  act.points = [[x, y]]
  if (act.pencilZoom) {
    Object.assign(act, {
      started: performance.now(), clientX: e.clientX, clientY: e.clientY,
      origin: canvas.getBoundingClientRect(), precise: [], consumed: 0,
    })
    matchPencil(act)
  }
  act.node = art(o)
  canvas.append(act.node)
  broadcast(act)
}
function updateShape(a, tip) {
  a.shape = adjustShape(a.fit, a.heldAt, tip, scale)
  a.node.setAttribute('transform', 'translate(' + a.shape.x + ' ' + a.shape.y + ')')
  a.node.setAttribute('d', a.shape.d)
  broadcast(a)
  grow(a.shape.x + a.shape.w + 12, a.shape.y + a.shape.h)
}
function move(e) {
  if (!act || act.id !== e.pointerId) return
  const a = act,
    [x, y] = toLocal(e),
    dx = x - a.x,
    dy = y - a.y
  if (a.type === 'hand') {
    panTo(a.left + a.cx - e.clientX, a.top + a.cy - e.clientY)
    return
  }
  grow(x + 12, y)
  if (a.type === 'erase') {
    if (a.cut) {
      a.cut.move(x, y)
      erasePreview(a)
      return
    }
    a.erase(x, y)
    erasePreview(a)
    return
  }
  if (a.lasso) {
    const last = a.lasso.at(-1)
    if (Math.hypot(x - last[0], y - last[1]) * scale < 1.5) return
    a.lasso.push([x, y])
    a.trace.setAttribute('d', 'M' + a.lasso.join('L') + 'Z')
    return
  }
  if (a.type === 'select') {
    if (!a.area && Math.hypot(dx, dy) * scale < 4) return
    $('outline')?.remove()
    a.area = { x: Math.min(x, a.x), y: Math.min(y, a.y), w: Math.abs(dx), h: Math.abs(dy) }
    outline(a.area)
    return
  }
  if (a.type === 'move') {
    if (!dx && !dy && !a.dx && !a.dy) return
    a.dy = Math.max(-a.r.y, dy)
    a.dx = Math.max(dx, -a.r.x)
    const group = selection.size > 1
    const free = e.ctrlKey || e.metaKey
    if (group && !free) {
      // Align the whole box to its starting position. Pull away to release.
      const reach = Math.min(24 / scale, 9 / scale + Math.max(Math.abs(dx), Math.abs(dy)) * 0.06)
      if (Math.abs(dx) < Math.abs(dy) && Math.abs(dx) <= reach) a.dx = 0
      else if (Math.abs(dy) <= reach) a.dy = 0
    }
    if (group || selection.values().next().value.type === 'img') {
      const x = a.r.x + a.dx
      a.dx = Math.max(-a.r.x, a.dx + snapImage(x, x + a.r.w, free || (group && !a.dx)))
      const y = a.r.y + a.dy
      const offset = snapRow(y, y + a.r.h, free || (group && !a.dy))
      if (offset !== null && y + offset >= 0) a.dy += offset
      if (!group && !free) joinImages(a, x, y)
    }
    for (const o of selection) {
      const n = nodes.get(o)
      n.style.transform =
        'translate(' + (a.dx + (o.d ? o.x : 0)) + 'px,' + (a.dy + (o.d ? o.y : 0)) + 'px)'
    }
    grow(a.r.x + a.r.w + a.dx + 12, a.r.y + a.r.h + a.dy)
    showSelection({ ...a.r, x: a.r.x + a.dx, y: a.r.y + a.dy })
    return
  }
  if (a.type === 'scale') {
    if (dx || dy || a.next) resizeImage(a, dx, dy, e.ctrlKey)
    return
  }

  if (a.fit) {
    updateShape(a, [x, y])
    return
  }
  if (a.type === 'line') {
    a.points[1] = [x, y]
    a.node.setAttribute('d', 'M' + a.x + ' ' + a.y + 'L' + x + ' ' + y)
    broadcast(a)
    return
  }
  const samples = e.getCoalescedEvents?.() || []
  const box = canvas.getBoundingClientRect()
  // Keep closely spaced Pencil samples when reversing direction. At high
  // zoom, a fixed half page unit used to drop over a point of screen travel.
  const spacing = a.pencilZoom ? 0.2 / a.pencilZoom : 0.5
  for (const item of samples.length ? samples : [e]) {
    const pt = [
        Math.max(0, (item.clientX - box.left) / scale),
        Math.max(0, (item.clientY - box.top) / scale),
      ],
      last = a.points.at(-1)
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < spacing) continue
    a.points.push(pt)
  }
  if (a.type === 'pen' && prefs.holdShape) {
    if (!a.anchor || Math.hypot(x - a.anchor[0], y - a.anchor[1]) * scale > 4) {
      clearTimeout(a.timer)
      a.anchor = [x, y]
      a.timer = setTimeout(() => {
        if (act !== a) return
        a.fit = recognize(inkPoints(a), scale)
        if (!a.fit) return
        cancelAnimationFrame(a.frame)
        a.frame = null
        a.heldAt = a.points.at(-1)
        updateShape(a, a.heldAt)
      }, 450)
    }
  }
  if (!a.frame)
    a.frame = requestAnimationFrame(() => {
      a.node.setAttribute('d', stroke(inkPoints(a), 0, 0, steady, a.pencilZoom, a.cache ||= {}))
      broadcast(a)
      a.frame = null
    })
}

export function finish() {
  $('paper').classList.remove('aligning', 'snapLeft', 'snapRight', 'snapRow')
  $('inlineText')?.finishEdit()
  const a = act
  if (!a) return
  act = null
  if (a.type === 'erase') {
    if (a.eraseFrame) {
      cancelAnimationFrame(a.eraseFrame)
      sendErase(a)
    }
    window.dispatchEvent(new Event('inkLift'))
  }
  if (a.o) {
    window.dispatchEvent(new Event('inkLift'))
    cancelAnimationFrame(a.frame)
    clearTimeout(a.timer)
    a.node.remove()
    if (a.shape) {
      commit([...doc.items, { ...a.o, ...a.shape }], true)
      return
    }
    let x = Infinity,
      y = Infinity,
      u = 0,
      v = 0
    const points = inkPoints(a)
    for (const [i, j] of points) {
      x = Math.min(x, i)
      y = Math.min(y, j)
      u = Math.max(u, i)
      v = Math.max(v, j)
    }
    commit(
      [...doc.items, { ...a.o, x, y, w: u - x, h: v - y, d: stroke(points, x, y, steady, a.pencilZoom) }],
      true
    )
  } else if (a.lasso) {
    a.trace.remove()
    if (a.lasso.length > 2) {
      for (const o of encircled(a.lasso, doc.items, nodes)) selection.add(o)
    } else if (a.hit) selection.add(a.hit)
    showSelection()
  } else if (a.cut?.cuts.size) commit(doc.items.flatMap((o) => a.cut.cuts.get(o) ?? [o]))
  else if (a.erased?.size) commit(doc.items.filter((o) => !a.erased.has(o)))
  else if (a.type === 'select' && a.hit && !a.area) {
    selection.add(a.hit)
    showSelection()
  } else if (a.area) {
    const r = a.area
    selection = new Set(
      doc.items.filter(
        (o) => !(o.type === 'img' && r.x >= o.x && r.y >= o.y &&
          r.x + r.w <= o.x + o.w && r.y + r.h <= o.y + o.h) &&
          o.x + o.w >= r.x && o.x <= r.x + r.w && o.y + o.h >= r.y && o.y <= r.y + r.h
      )
    )
    showSelection()
  } else if (a.next || a.dx || a.dy) {
    const next = new Set(),
      list = doc.items.map((o) => {
        if (!selection.has(o)) return o
        const n = a.next || { ...o, x: o.x + a.dx, y: o.y + a.dy }
        next.add(n)
        return n
      })
    selection = next
    commit(list)
  } else if (a.type === 'move' || a.type === 'scale' || a.type === 'hand') showSelection()
  if (prefs.returnToPen && (a.cut?.cuts.size || a.erased?.size)) choose('pen')
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Alt') canvas.classList.add('annotate')
})
window.addEventListener('keyup', (e) => {
  if (e.key === 'Alt') canvas.classList.remove('annotate')
})
// A second finger changes a tentative object drag into a pinch. No edit or
// undo entry should survive that transition.
function fingerSelect(e) {
  if (hand || (tool === 'hand' && !at(e))) return
  if (tool !== 'hand' && (tool !== 'lasso' && (tool !== 'select' || (!at(e) && !e.target.closest('[data-grip]'))))) return
  const previous = new Set(selection)
  down(e)
  const action = act
  if (!action) return
  return {
    move,
    finish,
    cancel() {
      if (act !== action) return
      act = null
      action.trace?.remove()
      for (const o of selection) nodes.get(o).style.removeProperty('transform')
      if (action.next) {
        const { x, y, w, h } = action.obj
        const node = nodes.get(action.obj)
        for (const [k, value] of Object.entries({ x, y, width: w, height: h })) node.setAttribute(k, value)
      }
      $('paper').classList.remove('aligning', 'snapLeft', 'snapRight', 'snapRow')
      selection = previous
      showSelection()
    },
  }
}
const resetTouch = !isIPad ? null : touchNavigation(canvas, view, {
  scale: () => scale,
  zoomBase,
  fitScale: () => view.clientWidth / contentWidth(),
  zoom: (target) => layout(target.zoom, 0, 0, target),
  panTo,
  busy: () => !!act || !doc || $('dialog').open,
  select: fingerSelect,
  clearSelection() {
    selection.clear()
    showSelection()
  },
})
canvas.onpointerdown = down
canvas.onpointermove = move
canvas.onlostpointercapture =
  canvas.onpointercancel =
  canvas.onpointerup =
    (e) => {
      if (act?.id === e.pointerId) {
        if (e.type === 'pointerup' && (act.o || act.cut || act.erase || act.lasso || act.type === 'move' || act.type === 'scale'))
          move(e)
        finish()
      }
    }
canvas.ondblclick = (e) => {
  const o = at(e) || document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-ink]')?.obj
  if (tool === 'select' && o?.type === 'text') {
    const [x, y] = toLocal(e)
    textInput(o.x, o.y, o, !!o.ruled, { x, y })
  }
}
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    hand = false
    canvas.classList.remove('pan')
  }
})
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !$('dialog').open && !e.target.closest?.('input,textarea,#popup button')) {
    hand = true
    canvas.classList.add('pan')
    e.preventDefault()
  }
})
window.addEventListener('blur', () => {
  hand = false
  canvas.classList.remove('annotate', 'pan')
  finish()
})
const textInset = 16

function lineAt(y, obj) {
  const { start, step } = ruling(doc.paper)
  const left = LEFT + textInset
  let base = start + Math.max(0, Math.round((y - start) / step)) * step
  // A click just below a pasted exercise should land on the first clear line.
  if (obj?.type !== 'img') {
    for (const o of doc.items) {
      if (o.type !== 'img' || o.x > left + WRITE || o.x + o.w <= left) continue
      const bottom = o.y + o.h
      if (y >= bottom && base - prefs.font < bottom && base >= o.y - step / 2)
        base = start + Math.ceil((bottom + prefs.font - start) / step) * step
    }
  }
  const original = obj?.ruled
    ? obj
    : doc.items.find((o) => {
        if (!o.ruled || Math.abs(o.x - left) > 1) return false
        const delta = base - o.y - o.baseline
        return (
          delta >= -0.5 &&
          delta < o.h - o.baseline &&
          Math.abs(delta - Math.round(delta / o.step) * o.step) < 0.5
        )
      })
  return { x: left, y: base, step, original }
}
function textInput(x, y, original, ruled = !!original?.ruled, click) {
  if ($('inlineText')) return
  selection.clear()
  showSelection()
  const input = el('textarea'),
    paper = $('paper'),
    ctx = document.createElement('canvas').getContext('2d')
  const old = nodes.get(original)
  if (old) {
    x = original.x
    y = original.y
    old.style.visibility = 'hidden'
  }
  const origin = doc
  const metrics = ruled ? lineMetrics(input) : null
  const { step, start } = ruled && original ? original : ruling(doc.paper)
  const base = ruled && original ? original.y + original.baseline : y
  let size = original?.size || prefs.font
  let ink = original || penAt(x,y)
  input.dataset.inkColor = ink.color
  input.id = 'inlineText'
  input.spellcheck = false
  input.setAttribute('autocorrect', 'off')
  input.setAttribute('aria-label', 'Page text')
  input.wrap = ruled ? 'soft' : 'off'
  if (ruled) {
    input.className = 'ruledText'
    input.rows = 1
  } else input.placeholder = 'Type here…'
  input.value = original?.text || ''
  input.style.color = old?.getAttribute('fill') || (ink.fixedInk ? ink.color : inkColor(ink.color))
  input.style.left = x * scale + 'px'
  input.style.top = y * scale + 'px'
  input.style.transform = 'scale(' + scale + ')'
  paper.append(input)
  updateStatus()
  notify()
  const sizes = segments(paper, { 18: '18', 22: '22', 28: '28', 36: '36', 48: '48' }, size, (k) => {
    size = Number(k)
    fit()
  })
  sizes.id = 'textSizes'
  if (!document.body.classList.contains('focus')) $('path').insertBefore(sizes, $('pin'))
  else if (ruled)
    sizes.style.top =
      Math.max(view.scrollTop - HEAD * scale + 6, (base - size) * scale - sizes.offsetHeight - 6) + 'px'
  sizes.onpointerdown = (e) => e.preventDefault()
  sizes.onmousedown = (e) => e.preventDefault()
  sizes.style.left =
    clamp(x * scale, view.scrollLeft + 4, view.scrollLeft + view.clientWidth - sizes.offsetWidth - 8) +
    'px'
  function fit() {
    if (ruled) {
      const baseline = metrics.configure(WRITE - textInset, size, step)
      input.style.top = (base - baseline) * scale + 'px'
      input.style.height = 'auto'
      const height = Math.max(step, input.scrollHeight)
      input.style.height = height + 2 + 'px'
      grow(x + WRITE - textInset, base + height)
      return
    }
    ctx.font = size + 'px Quattro, "Segoe UI", sans-serif'
    input.style.fontSize = size + 'px'
    const lines = input.value.split('\n')
    const w = lines.reduce((max, line) => Math.max(max, ctx.measureText(line).width), 0),
      h = lines.length * size * 1.4
    input.style.width = Math.max(w + size, 6 * size) + 'px'
    input.style.height = Math.ceil(h + 2) + 'px'
    const top = y * scale - sizes.offsetHeight - 6
    sizes.style.top = (top + HEAD * scale < view.scrollTop ? (y + h) * scale + 6 : top) + 'px'
    grow(x + w + size, y + h + 10)
    return { w, h }
  }
  function end(save) {
    if (!input.isConnected) return
    input.onblur = null
    const box = fit()
    const measured = ruled && save ? metrics.measure(input.value, step) : box
    metrics?.remove()
    input.remove()
    updateStatus()
    notify()
    sizes.remove()
    if (old) old.style.visibility = ''
    if (!save || origin !== doc) return
    const text = input.value
    const color = input.dataset.inkColor
    if (!text.trim()) {
      if (original) commit(doc.items.filter((o) => o !== original))
      return
    }
    if (original && original.text === text && original.size === size && color === original.color && ink.fixedInk === original.fixedInk) return
    const o = { ...original, type: 'text', fixedInk: !!ink.fixedInk, x, y, ...measured, size, color, text }
    if (ruled) {
      o.ruled = true
      o.step = step
      o.start = start
      o.baseline = Math.min(size, base)
      o.y = base - o.baseline
      o.h = o.baseline + (visualLines(o).length - 1) * step + size * 0.3
    }
    prefs.font = size
    remember()
    commit(original ? doc.items.map((i) => (i === original ? o : i)) : [...doc.items, o])
    choose('select')
  }
  input.oninput = () => {
    fit()
    if (ruled) followCaret()
  }
  function followCaret() {
    const { row, col } = metrics.caret(input.value, input.selectionEnd)
    const y = (base + HEAD + row * step) * scale,
      px = (x + col) * scale
    if (y + size * scale * 0.4 > view.scrollTop + view.clientHeight)
      view.scrollTop = y - view.clientHeight + step * scale + 24
    else if (y - size * scale < view.scrollTop) view.scrollTop = Math.max(0, y - (size + step) * scale)
    if (px > view.scrollLeft + view.clientWidth - 18) view.scrollLeft = px - view.clientWidth + 50
    else if (px < view.scrollLeft + 12) view.scrollLeft = Math.max(0, px - LEFT * scale)
  }
  if (ruled)
    input.onkeyup = (e) => {
      if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') followCaret()
    }
  input.applyInk = (value) => {
    input.dataset.inkColor = value
    ink = penAt(x,y)
    input.dataset.inkColor = ink.color
    input.style.color = ink.fixedInk ? ink.color : inkColor(ink.color)
    notify()
  }
  input.finishEdit = () => end(true)
  input.onblur = (e) => {
    if (e.relatedTarget?.closest('#colors,.colorMenu')) return
    end(true)
  }
  input.onkeydown = (e) => {
    e.stopPropagation()
    if (e.key === 'Escape' && !$('popup').hidden) {
      hide()
      return
    }
    if (e.isComposing) return
    const ctrl = e.ctrlKey || e.metaKey
    if (e.key === 'Escape' || (ctrl && (e.key === 'Enter' || e.key.toLowerCase() === 's'))) {
      e.preventDefault()
      end(e.key !== 'Escape')
    }
  }
  fit()
  input.focus({ preventScroll: true })
  let caret = input.value.length
  if (original && click) {
    const lines = visualLines(original)
    const row = clamp(
      Math.round((click.y - y - (ruled ? original.baseline : size)) / (ruled ? step : size * 1.4)),
      0,
      lines.length - 1
    )
    const span = old.children[row]
    let pos = 0
    for (let i = 0; i < row; i++) {
      pos += lines[i].length
      if (input.value[pos] === '\n') pos++
    }
    const index = span?.getCharNumAtPosition(new DOMPoint(click.x, click.y)) ?? -1
    caret = pos + (index < 0 ? (click.x < x ? 0 : lines[row].length) : index)
  }
  input.setSelectionRange(caret, caret)
  if (ruled) followCaret()
}

export async function addImage(file, paste = false) {
  if (!file || !doc) return
  const origin = doc,
    img = new Image(),
    url = URL.createObjectURL(file)
  try {
    img.src = url
    await img.decode()
    if (img.naturalWidth * img.naturalHeight > 60000000) throw Error('Image too large.')
    const signature = new Uint8Array(await file.slice(0, 8).arrayBuffer())
    const jpeg = signature[0] === 255 && signature[1] === 216 && signature[2] === 255
    const png = signature.join(',') === '137,80,78,71,13,10,26,10'
    const ext = jpeg ? 'jpeg' : 'png'
    let data
    if (jpeg || png) {
      if (file.size > 32 * 1024 * 1024) throw Error('Image exceeds 32 MB.')
      data = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
    } else {
      const c = el('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      c.getContext('2d').drawImage(img, 0, 0)
      data = c.toDataURL('image/png').split(',')[1]
    }
    if (!data || data.length > 44739244) throw Error('Image exceeds 32 MB.')
    if (origin !== doc || view.inert) throw Error('Page changed. Paste the image again.')
    const images = new Set(doc.items.filter((o) => o.type === 'img').map((o) => o.file))
    if ([...images].reduce((n, id) => n + assets[id].length, data.length) > 139810000)
      throw Error('Images exceed 100 MB. Start another page.')
    const top = view.scrollTop / scale - HEAD, left = view.scrollLeft / scale
    const here = paste && lastClick?.page === doc.id && lastClick.x >= left && lastClick.y >= top &&
      lastClick.x < left + view.clientWidth / scale && lastClick.y < top + view.clientHeight / scale
    const y = here ? lastClick.y : Math.max(0, top + 40, paste ? 0 : extent() + 32),
      // Always leave both upper corner handles in view, even with a narrow window.
      w = Math.min(WRITE, Math.max(32, view.clientWidth / scale - 72)),
      h = (w * img.naturalHeight) / img.naturalWidth
    if (h > 50000) throw Error('Image is too tall.')
    const x = here ? lastClick.x : left + LEFT
    const o = { type: 'img', x, y, w, h, file: crypto.randomUUID() + '.' + ext }
    assets[o.file] = data
    selection.clear()
    height = Math.max(height, y + h + 1400)
    dimensions()
    grow(x + w + 16, y + h)
    commit([...doc.items, o])
    if (tool !== 'select') choose('select')
    selection.add(o)
    showSelection()
    if (!paste && (y + h + HEAD + 12) * scale > view.scrollTop + view.clientHeight)
      view.scrollTop = (y + HEAD - 40) * scale
    toast('Drag to move · Drag a corner to resize')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function insertPDF(file) {
  if (file.size > 100 * 1024 * 1024) throw Error('PDF exceeds 100 MB.')
  const origin = doc
  toast('Reading PDF…')
  const pdf = await import('./pdfReader.js')
  // Load the parser locally, including under WKWebView's private URL scheme.
  await import('./pdfParser.js')
  const task = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, useWorkerFetch: false })
  const items = [], media = {}
  let offset = 0, bytes = 0
  try {
    const source = await task.promise
    for (let n = 1; n <= source.numPages; n++) {
      if (origin !== doc) throw Error('Page changed. Import again.')
      const page = await source.getPage(n)
      const ratio = WRITE / page.getViewport({ scale: 1 }).width
      const viewport = page.getViewport({ scale: ratio })
      const { items: runs } = await page.getTextContent()
      const text = runs.filter(run => run.str?.trim())
      const start = items.length
      const graphics = !text.length || (await page.getOperatorList()).fnArray.some(op =>
        [pdf.OPS.paintImageXObject, pdf.OPS.paintInlineImageXObject, pdf.OPS.paintImageMaskXObject,
          pdf.OPS.constructPath, pdf.OPS.shadingFill].includes(op))
      if (text.length) {
        for (const run of text) {
          const [x, y] = viewport.convertToViewportPoint(run.transform[4], run.transform[5])
          const size = clamp(run.height * ratio, 1, 240)
          items.push({ type:'text', text:run.str, x:LEFT + Math.max(0,x), y:offset + Math.max(0,y-size),
            size, fixedInk:graphics, color:graphics ? '#212121' : '#f4eee5', w:run.width * ratio, h:size*1.4 })
        }
      }
      if (graphics) {
        const canvas = el('canvas')
        const target = page.getViewport({ scale: ratio * Math.min(2, Math.sqrt(12000000/(WRITE*viewport.height))) })
        canvas.width = Math.ceil(target.width)
        canvas.height = Math.ceil(target.height)
        const context = canvas.getContext('2d')
        // Keep diagrams and scans beneath the editable text runs.
        if (text.length) context.fillText = context.strokeText = () => {}
        await page.render({ canvasContext:context, viewport:target }).promise
        const key = crypto.randomUUID() + '.png'
        if (text.length && !new Uint32Array(context.getImageData(0,0,canvas.width,canvas.height).data.buffer)
            .some(pixel => pixel !== 0xffffffff)) {
          for (let i = start; i < items.length; i++) {
            items[i].fixedInk = false
            items[i].color = '#f4eee5'
          }
          canvas.width = 0
          offset += viewport.height + 32
          page.cleanup()
          continue
        }
        const data = canvas.toDataURL().split(',')[1]
        canvas.width = 0
        if (!data || data.length > 44739244 || (bytes += data.length) > 139810000) throw Error('PDF images are too large.')
        media[key] = data
        items.splice(start,0,{type:'img',file:key,x:LEFT,y:offset,w:WRITE,h:viewport.height})
      }
      offset += viewport.height + 32
      page.cleanup()
    }
    if (origin !== doc || act || view.inert || $('inlineText')) throw Error('Page changed. Import again.')
    const used = new Set(doc.items.filter(o => o.file).map(o => o.file))
    for (const key of used) bytes += assets[key].length
    if (bytes > 139810000 || offset + extent() > 9900000 || JSON.stringify(items).length > 12000000)
      throw Error('PDF too large for this page.')
    const top = extent() + 32
    for (const item of items) item.y += top
    Object.assign(assets, media)
    selection.clear()
    commit(doc.items.concat(items))
    grow(LEFT + WRITE, extent())
    view.scrollTop = (top + HEAD - 20) * scale
    toast('PDF imported')
  } finally { await task.destroy() }
}
