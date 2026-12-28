import { $, toast } from './ui.js'
import { doc, assets, blank, validate } from './store.js'
import { selection, removeSelection, placeItems, busy, view } from './drawing.js'

// Use the browser clipboard event so an ordinary screenshot copied later wins.
// A selection carries its own image bytes and can be pasted into another notebook.
const mime = 'application/x-whynote+json'
function payload() {
  const items = doc.items.filter((o) => selection.has(o))
  const media = {}
  for (const o of items) if (o.type === 'img') media[o.file] = assets[o.file]
  return { items, media }
}

// macOS may route command-C/X through the native Edit menu, bypassing keydown.
function nativeCopy(event) {
  if (event.defaultPrevented || $('dialog').open || !selection.size || busy() ||
      ['input','textarea'].includes(event.target.localName)) return
  const data = payload()
  event.clipboardData.setData(mime, JSON.stringify(data))
  event.clipboardData.setData('text/plain', data.items.filter(o => o.type === 'text').map(o => o.text).join('\n') || 'WhyNote selection')
  event.preventDefault()
  if (event.type === 'cut' && event.clipboardData.types.includes(mime)) removeSelection()
}
if (window.webkit?.messageHandlers?.macNotebook) {
  document.addEventListener('copy', nativeCopy)
  document.addEventListener('cut', nativeCopy)
}

export function copySelection(cut) {
  if (!selection.size || busy() || view.inert) return
  const data = payload()
  const encoded = JSON.stringify(data)
  let written = false
  function write(e) {
    e.preventDefault()
    e.clipboardData.setData(mime, encoded)
    const text = data.items
      .filter((o) => o.type === 'text')
      .map((o) => o.text)
      .join('\n')
    e.clipboardData.setData('text/plain', text || 'WhyNote selection')
    written = e.clipboardData.types.includes(mime)
  }
  document.addEventListener('copy', write, { once: true })
  try {
    // This synchronous selection command runs only inside the user's shortcut.
    if (!document.execCommand('copy') || !written) throw Error('Could not access the clipboard.')
    if (cut) removeSelection()
    toast(cut ? 'Selection cut' : 'Selection copied')
  } catch {
    toast('Could not copy. The selection has been kept.')
  } finally {
    document.removeEventListener('copy', write)
  }
}

function unpack(raw) {
  if (raw.length > 174 * 1024 * 1024) throw Error('Selection too large.')
  const { items, media } = JSON.parse(raw)
  if (!items?.length || !media || typeof media !== 'object') throw Error('Invalid selection.')
  validate({ doc: { ...blank(), items }, assets: media })
  const incoming = {},
    ids = new Map()
  const used = new Set(doc.items.filter((o) => o.type === 'img').map((o) => o.file))
  for (const o of items) {
    if (o.x < 0 || o.y < 0) throw Error('Invalid position.')
    if (o.type !== 'img') continue
    const file = o.file,
      data = media[file]
    if (!ids.has(file)) {
      if (
        typeof data !== 'string' ||
        data.length > 44739244 ||
        !/^[a-zA-Z0-9+/]+={0,2}$/.test(data) ||
        data.length % 4 ||
        !data.startsWith(file.endsWith('.png') ? 'iVBORw0KGgo' : '/9j/')
      )
        throw Error('Invalid image in selection.')
      const id =
        assets[file] && assets[file] !== data
          ? crypto.randomUUID() + '.' + file.split('.').at(-1)
          : file
      ids.set(file, id)
      used.add(id)
      incoming[id] = data
    }
    o.file = ids.get(file)
  }
  if ([...used].reduce((sum, id) => sum + (incoming[id] || assets[id]).length, 0) > 139810000)
    throw Error('Images exceed 100 MB on this page.')
  if (JSON.stringify([...doc.items, ...items]).length > 33000000)
    throw Error('Not enough space on this page.')
  return { items, incoming }
}

export function pasteSelection(e) {
  if (!e.clipboardData?.types.includes(mime)) return false
  e.preventDefault()
  if (!doc || busy() || view.inert || $('dialog').open) return true
  try {
    const { items, incoming } = unpack(e.clipboardData.getData(mime))
    Object.assign(assets, incoming)
    placeItems(items)
  } catch (error) {
    toast('Could not paste. ' + error.message)
  }
  return true
}
