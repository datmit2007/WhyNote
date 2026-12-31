import { observe, record, checkClocks } from './causal.js'
import { identify } from './identity.js'
import { $, host, toast } from './ui.js'
export const prefs = {
  theme: 'Default',
  mode: 'dark',
  tabs: [],
  current: '',
  folded: [],
  stars: [],
  favourites: [],
  zoom: '100%',
  pen: '#f4eee5',
  mark: '#fff289',
  width: 4,
  marker: 20,
  font: 28,
  showGuide: false,
  holdShape: true,
  eraser: 'stroke',
  eraseWidth: 20,
  horizontal: {},
  sidebar: 0,
  positions: {},
}
export const paperDefaults = {
  followTheme: true,
  pattern: 'lines',
  gap: 59,
  paper: '#1b1b1b',
  rule: '#343434',
  edge: '#624344',
}
export const library = { pages: [], folders: [] }
export let doc = null,
  assets = {},
  path = '',
  error = null
export let changeTag
let observed
let delay,
  prefsDelay,
  revision = 0,
  saved = 0,
  writing = null,
  storedFiles = new Set()
export const title = (p) => p.split('/').at(-1)
export const parent = (p) => p.split('/').slice(0, -1).join('/')
export const join = (dir, n) => (dir ? dir + '/' + n : n)
export function syncPrefs() {
  clearTimeout(prefsDelay)
  return host('prefs', { settings: prefs })
}
export function remember() {
  clearTimeout(prefsDelay)
  prefsDelay = setTimeout(syncPrefs, 350)
}
export function blank() {
  return {
    version: 1,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    paper: { ...paperDefaults },
    items: [],
  }
}
export async function scan() {
  const data = await host('list')
  Object.assign(library, data)
  return data.settings
}
function status(label, bad = false) {
  $('saveState').dataset.label = label
  $('saveState').classList.toggle('bad', bad)
  updateStatus()
}
export function updateStatus() {
  const state = $('saveState')
  state.textContent =
    $('inlineText') && !state.classList.contains('bad') ? 'Editing' : state.dataset.label
}
export function validate(data) {
  const page = data.doc,
    finite = Number.isFinite,
    hex = (c) => /^#[\da-f]{6}$/i.test(c)
  if (
    page?.version !== 1 ||
    !Array.isArray(page.items) ||
    !page.paper ||
    !['lines', 'dots', 'blank', 'grid'].includes(page.paper.pattern) ||
    ![page.paper.paper, page.paper.edge, page.paper.rule].every(hex) ||
    !(page.paper.gap >= 24 && page.paper.gap <= 120)
  )
    throw Error('Invalid page.')
  for (const o of page.items) {
    if (
      o.ruled &&
      (o.type !== 'text' ||
        typeof o.text !== 'string' ||
        ![o.step, o.start, o.baseline].every(finite) ||
        o.step < 12 ||
        o.step > 120 ||
        !Array.isArray(o.wraps) ||
        o.wraps.some(
          (n, i) => !Number.isInteger(n) || n <= (o.wraps[i - 1] || 0) || n >= o.text.length
        ))
    )
      throw Error('Invalid ruled text.')
    if (
      !['text', 'img', 'pen', 'line', 'mark'].includes(o.type) ||
      ![o.x, o.y, o.w, o.h].every(finite) ||
      o.w < 0 ||
      o.h < 0 ||
      o.x + o.w > 10000000 ||
      o.y + o.h > 10000000 ||
      (o.type === 'img' && (!o.w || !o.h))
    )
      throw Error('Invalid object.')
    if (o.type === 'img') {
      if (!/^[a-z0-9-]+\.(png|jpeg)$/.test(o.file) || !data.assets[o.file])
        throw Error('An image is missing.')
    } else if (
      !hex(o.color) ||
      !finite(o.size) ||
      o.size <= 0 ||
      o.size > 240 ||
      (o.type === 'text'
        ? typeof o.text !== 'string'
        : typeof o.d !== 'string' || !/^[MLQCHVZ0-9 ,.-]+$/i.test(o.d))
    )
      throw Error('Invalid stroke or text.')
  }
  identify(page)
  checkClocks(page)
  return data
}
function content(page, files, known) {
  const used = {}
  for (const o of page.items)
    if (o.type === 'img') used[o.file] = known?.has(o.file) ? null : files[o.file]
  return { doc: page, assets: used }
}
export async function create(id, data = { doc: blank(), assets: {} }, local = true) {
  for (const item of data.doc.items) item.id ||= crypto.randomUUID()
  validate(data)
  await host('new', { path: id, ...content(data.doc, data.assets) })
  library.pages.push(id)
  library.dates ||= Object.create(null)
  library.dates[id] = Date.parse(data.doc.createdAt) || Date.now()
  if (local) window.dispatchEvent(new CustomEvent('notebookCreated', { detail: { path: id, id: data.doc.id } }))
}
export async function load(id) {
  if (id === path && doc) return
  await flush()
  const data = validate(await host('read', { path: id }))
  doc = data.doc
  observed = observe(doc)
  if (!Number.isFinite(Date.parse(doc.createdAt))) doc.createdAt = data.createdAt || null
  assets = data.assets
  path = id
  changeTag = crypto.randomUUID()
  revision = saved = 0
  error = null
  storedFiles = new Set(Object.keys(assets))
  status('Saved')
  // The connection may be paused or offline, so a heartbeat cannot refresh
  // the status badge for a newly selected tab.
  window.dispatchEvent(new Event('wifiState'))
}
export function relocate(from, to, folder, remote = false, privateMove = false) {
  function change(id) {
    return (folder ? id.startsWith(from + '/') : id === from) ? to + id.slice(from.length) : id
  }
  path = change(path)
  window.dispatchEvent(new CustomEvent("notebookMove", { detail: { from, to, folder, remote, privateMove } }))
  prefs.current = path
  for (let key of ['tabs', 'stars']) prefs[key] = prefs[key].map(change)
  for (const key of ['positions', 'horizontal'])
    prefs[key] = Object.fromEntries(Object.entries(prefs[key]).map(([k, v]) => [change(k), v]))
  if (folder) prefs.folded = prefs.folded.map(id => id === from ? to : change(id))
  remember()
}
// Incoming changes go through the same validated, atomic save path.
export function applyRemote(data) {
  if (!doc || data.doc.id !== doc.id) throw Error('Page changed.')
  validate(data)
  doc = data.doc
  observed = observe(doc)
  assets = data.assets
  dirty(true)
}
export function unload() {
  doc = observed = null
  path = ''
  assets = {}
}
export function dirty(remote = false) {
  if (doc && prefs.wifi?.self && !remote)
    observed = record(doc, observed, prefs.wifi.self)
  window.dispatchEvent(new Event("notebookEdit"))
  changeTag = crypto.randomUUID()
  revision++
  clearTimeout(delay)
  status('Saving…')
  delay = setTimeout(() => flush().catch((e) => toast(e.message)), 220)
}
export async function flush() {
  clearTimeout(delay)
  if (!doc || saved === revision) return
  if (writing) return writing
  async function writeChanges() {
    while (saved !== revision) {
      const target = revision
      // Existing images stay in the file layer. Only send new image bytes over WebView.
      const data = content(doc, assets, storedFiles)
      await host('save', { path, ...data })
      saved = target
      storedFiles = new Set(Object.keys(data.assets))
    }
  }
  writing = writeChanges()
  try {
    await writing
    error = null
    status('Saved')
  } catch (e) {
    error = e
    status('Save failed · Retry', true)
    throw e
  } finally {
    writing = null
  }
}
$('saveState').onclick = () => flush()
export async function copyPage(id, source = path) {
  const data = source === path ? { doc, assets } : validate(await host('read', { path: source }))
  const copy = { ...data.doc, id: crypto.randomUUID(), createdAt: new Date().toISOString() }
  await create(id, { doc: copy, assets: data.assets })
  if (source === path && error) {
    saved = revision
    error = null
  }
}
