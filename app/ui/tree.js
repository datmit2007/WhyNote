import { $, el, icon, button, menu, isIPad } from './ui.js'
import { prefs, library, path, parent, title, remember } from './store.js'
import { under } from './links.js'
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
export function renderTree({ starred, go, newPage, newFolder, rename, remove, pageMenu, moveMenu, moveEntry, tree }, draft) {
  const mode = prefs.sortPages
  const names = (a, b) => order.compare(a, b) * (mode === 'reverse' ? -1 : 1)
  const sort = (a, b) => {
    if (mode === 'newest' || mode === 'oldest') {
      const x = library.dates?.[a], y = library.dates?.[b]
      if (x && y && x !== y) return (x - y) * (mode === 'newest' ? -1 : 1)
      if (!!x !== !!y) return x ? -1 : 1
    }
    return names(a, b)
  }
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
      for (const f of (folders.get(dir) || []).sort(names)) {
        const row = el('div', 'row'),
          open = !prefs.folded.includes(f)
        row.append(icon(open ? 'ChevronDown' : 'ChevronRight', 15), el('span', '', title(f)))
        node.append(row)
        row.dataset.folder = f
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
              ['Move to…', () => moveMenu(row, f, true, e), 'FolderInput'],
              ['Rename', () => rename(f, true, row.querySelector('span')), 'SquarePen'],
              ...(!folders.has(f) && !pages.has(f)
                ? [['Delete empty folder', () => remove(f, true), 'Trash2']]
                : []),
            ],
            e
          )
        bindPress(row, moveEntry)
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
      bindPress(row, moveEntry)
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
export function bindPress(row, moveEntry) {
  const activate = row.onclick, show = row.oncontextmenu
  let press, target, suppress = false
  function indicate(next) {
    target?.classList.remove('dropTarget')
    target = next
    target?.classList.add('dropTarget')
  }
  const cancel = () => {
    if (!press) return
    clearTimeout(press.timer)
    indicate(null)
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
    if (press?.id !== e.pointerId) return
    if (!press.dragging && Math.hypot(e.clientX - press.x, e.clientY - press.y) <= 7) return
    if (!moveEntry || e.pointerType !== 'mouse') return cancel()
    clearTimeout(press.timer)
    press.dragging = true
    const hit = document.elementFromPoint(e.clientX, e.clientY)
    const next = hit?.closest('[data-folder]') || (hit === $('tree') ? hit : null)
    const from = row.dataset.folder, dir = next?.dataset.folder
    indicate(from && dir && (from === dir || under(dir, from)) ? null : next)
  }
  row.onlostpointercapture = row.onpointercancel = e => {
    if (press?.id === e.pointerId) cancel()
  }
  row.onpointerup = e => {
    if (press?.id !== e.pointerId) return
    const drop = target
    const dragging = press.dragging
    cancel()
    if (dragging) {
      if (drop && row.isConnected) moveEntry(row.dataset.note || row.dataset.folder,
        drop.dataset.folder || '', row.dataset.folder !== undefined)
      return
    }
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
