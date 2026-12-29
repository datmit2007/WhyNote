import { $, el, icon, button, menu, isIPad } from './ui.js'
import { prefs, library, path, parent, title, remember } from './store.js'
import { devices } from './syncFiles.js'
import { markPage, resetMarks, scope } from './wifi.js'

const order = new Intl.Collator('en', { numeric: true })
function byFolder(paths) {
  const groups = new Map()
  for (const id of paths) {
    const dir = parent(id)
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(id)
  }
  return groups
}
const searchKey = text => text.normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').replaceAll('đ', 'd')
export function renderTree({ starred, reverse, go, newPage, newFolder, rename, remove, pageMenu, tree }, draft) {
  const sort = (a, b) => order.compare(a, b) * (reverse ? -1 : 1)
  const root = $('tree'),
    query = $('search').value.trim().toLowerCase(),
    foldedQuery = searchKey(query),
    flat = starred || query
  const pages = flat ? new Map([['', library.pages.filter(id =>
    (!starred || prefs.stars.includes(id)) && (!query || searchKey(id).includes(foldedQuery)))]]) : byFolder(library.pages)
  const folders = flat ? new Map() : byFolder(library.folders)
  resetMarks()
  root.replaceChildren()
  $('files').classList.toggle('sel', !flat)
  $('stars').classList.toggle('sel', starred)
  function branch(node, dir) {
    if (draft?.dir === dir) node.append(draft.row)
    if (!flat)
      for (const f of (folders.get(dir) || []).sort(sort)) {
        const row = el('div', 'row'),
          open = !prefs.folded.includes(f)
        row.append(icon(open ? 'ChevronDown' : 'ChevronRight', 15), el('span', '', title(f)))
        node.append(row)
        row.dataset.tip = f
        row.onclick = () => {
          prefs.folded = open ? [...prefs.folded, f] : prefs.folded.filter((k) => k !== f)
          tree()
          remember()
        }
        row.oncontextmenu = (e) =>
          menu(
            row,
            [
              ['New page', () => newPage(f), 'FilePlus'],
              ['New subfolder', () => newFolder(f), 'FolderPlus'],
              ...(devices().some(cfg => cfg.peer) ? [['Share this folder…', () => scope(f), 'Wifi']] : []),
              ['Rename', () => rename(f, true, row.querySelector('span')), 'SquarePen'],
              ...(!folders.has(f) && !pages.has(f)
                ? [['Delete empty folder', () => remove(f, true), 'Trash2']]
                : []),
            ],
            e
          )
        bindPress(row)
        if (isIPad) {
          const more = button(row, 'Folder options', 'EllipsisVertical', (e) => {
            e.stopPropagation()
            row.oncontextmenu({ x: more.getBoundingClientRect().left, y: more.getBoundingClientRect().bottom })
          })
          more.className = 'folderMenu'
        }
        if (open) {
          let nest = el('div', 'nested')
          node.append(nest)
          branch(nest, f)
        }
      }
    for (const id of (pages.get(dir) || [])
      .sort(query ? (a, b) => Number(b.toLowerCase().includes(query)) - Number(a.toLowerCase().includes(query)) || sort(a, b) : sort)) {
      const row = el('div', 'row page' + (id === path ? ' sel' : ''))
      row.append(el('span', '', flat ? id : title(id)))
      row.dataset.tip = id
      row.dataset.note = id
      markPage(row)
      row.onclick = () => go(id)
      if (prefs.stars.includes(id)) row.append(icon('Bookmark', 13))
      row.oncontextmenu = (e) => pageMenu(row, id, e)
      bindPress(row)
      node.append(row)
    }
  }
  branch(root, '')
  if (!root.children.length)
    root.append(el('small', 'caption', flat ? 'No matching pages.' : 'Choose + to create a page.'))
}
// Keep native scrolling. Only a stationary primary press opens the menu.
// A hold must consume the following click, including a WebKit synthetic tap.
let cancelPress
document.addEventListener('pointerdown', () => cancelPress?.(), true)
window.addEventListener('blur', () => cancelPress?.())
window.addEventListener('scroll', () => cancelPress?.(), true)
export function bindPress(row) {
  const activate = row.onclick, show = row.oncontextmenu
  let press, suppress = false
  const cancel = () => {
    if (!press) return
    clearTimeout(press.timer)
    press = null
    suppress = true
    cancelPress = null
  }
  row.onpointerdown = e => {
    if (e.target.closest('input,button') || e.button !== 0 || !e.isPrimary) return
    suppress = false
    const x = e.clientX, y = e.clientY
    press = { x, y, id: e.pointerId }
    cancelPress = cancel
    if (e.isTrusted && !row.hasPointerCapture(e.pointerId))
      row.setPointerCapture(e.pointerId)
    press.timer = setTimeout(() => {
      cancel()
      if (!row.isConnected || document.hidden || $('inlineName')) return
      const rect = row.getBoundingClientRect()
      show(row.classList.contains('tab')
        ? { x: rect.left, y: rect.bottom + 4 }
        : { x: rect.right + 5, y: rect.top })
    }, 500)
  }
  row.onpointermove = e => {
    if (press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 9)
      cancel()
  }
  row.onlostpointercapture = row.onpointercancel = e => {
    if (press?.id === e.pointerId) cancel()
  }
  row.onpointerup = e => {
    if (press?.id !== e.pointerId) return
    cancel()
    if (e.pointerType === 'touch') {
      e.preventDefault()
      if (row.isConnected) activate()
    } else suppress = false
  }
  row.onclick = () => {
    if (!row.isConnected || suppress) return
    activate()
  }
  row.oncontextmenu = e => {
    if (e.target?.closest('input')) return
    e.preventDefault?.()
    if (suppress && e.pointerType === 'touch') return
    cancel()
    show(e)
  }
}
