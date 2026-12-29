import { $, el, button, host, menu, modal, promptName, hide, toast, icon, isIPad, isMac } from './ui.js'
import {
  prefs,
  library,
  path,
  scan,
  create,
  copyPage,
  load,
  unload,
  relocate,
  flush,
  syncPrefs,
  remember,
  title,
  parent,
  join,
  validate,
} from './store.js'
import {
  HEAD,
  view,
  reset,
  step,
  selection,
  removeSelection,
  choose,
  finish,
  busy,
  addImage,
} from './drawing.js'
import { tools, settings, focus, appearance } from './tools.js'
import { exportDialog, exportPage } from './pdf.js'
import { example } from './sample.js'
import { wifi, setupWifi, markPage, scope, pageSync } from './wifi.js'
import { mapped, uniquePath } from './links.js'
import { settled, devices } from './syncFiles.js'
import { copySelection, pasteSelection } from './clipboard.js'

let starred = false,
  reverse = false,
  sideVisible = innerWidth > 960,
  switching = false
const previous = [],
  next = []
// Renames from either device should keep Back and Forward usable.
window.addEventListener('notebookMove', ({ detail: { from, to, folder } }) => {
  for (const stack of [previous, next])
    for (const [i, id] of stack.entries()) stack[i] = mapped(id, from, to, folder)
  if (folder && nextFolder) nextFolder = nextFolder === from ? to : mapped(nextFolder, from, to, true)
})
const sort = (a, b) => a.localeCompare(b, 'en', { numeric: true }) * (reverse ? -1 : 1)
const exists = (id) => library.pages.includes(id)
let sideMotion, pageMotion
function side(on) {
  const panel = document.querySelector('aside')
  const animate = isIPad && on !== sideVisible && !matchMedia('(prefers-reduced-motion: reduce)').matches
  sideVisible = on
  $('reopen').hidden = on
  sideMotion?.cancel()
  pageMotion?.cancel()
  panel.classList.remove('closing')
  if (!animate) {
    panel.hidden = !on
    return
  }
  panel.hidden = false
  panel.classList.toggle('closing', !on)
  const width = panel.offsetWidth
  const timing = { duration: 185, easing: 'cubic-bezier(.22,.75,.25,1)' }
  const slide = (node, from, to) => node.animate([
    { transform: 'translateX(' + from + 'px)' },
    { transform: 'translateX(' + to + 'px)' },
  ], timing)
  sideMotion = slide(panel, on ? -width : 0, on ? 0 : -width)
  // In landscape the sidebar takes up space. Resize the paper just once.
  if (innerWidth > 960) pageMotion = slide(document.querySelector('main'), on ? -width : width, 0)
  sideMotion.onfinish = () => {
    panel.hidden = !sideVisible
    panel.classList.remove('closing')
  }
}
if (isIPad) matchMedia('(max-width: 960px)').addEventListener('change', (e) => side(!e.matches))
function reveal(id) {
  prefs.folded = prefs.folded.filter((p) => !id.startsWith(p + '/'))
  starred = false
  $('search').value = ''
  $('search').hidden = true
}
let nextFolder
function tree(draft) {
  const root = $('tree'),
    query = $('search').value.trim().toLowerCase(),
    flat = starred || query
  root.replaceChildren()
  $('files').classList.toggle('sel', !flat)
  $('stars').classList.toggle('sel', starred)
  function branch(node, dir) {
    if (draft?.dir === dir) node.append(draft.row)
    if (!flat)
      for (const f of library.folders.filter((p) => parent(p) === dir).sort(sort)) {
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
              ...(![...library.folders, ...library.pages].some((p) => p.startsWith(f + '/'))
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
    for (const id of library.pages
      .filter(
        (id) =>
          (flat || parent(id) === dir) &&
          (!starred || prefs.stars.includes(id)) &&
          id.toLowerCase().includes(query)
      )
      .sort(sort)) {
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
function bindPress(row) {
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
function renderNav() {
  tree()
  $('back').disabled = !previous.length
  $('forward').disabled = !next.length
  const tabs = $('tabs')
  tabs.replaceChildren()
  for (const id of prefs.tabs) {
    const t = el('div', 'tab' + (path === id ? ' sel' : ''))
    t.dataset.tip = id
    t.append(el('span', '', title(id)))
    t.onclick = () => go(id)
    t.onmousedown = (e) => {
      if (e.button === 1 && !e.target.closest('input')) {
        e.preventDefault()
        closeTab(id)
      }
    }
    if (!isIPad) t.ondblclick = () => rename(id, false, t.querySelector('span'))
    t.oncontextmenu = (e) => pageMenu(t, id, e)
    bindPress(t)
    button(
      t,
      'Close tab',
      'X',
      (e) => {
        e.stopPropagation()
        closeTab(id)
      },
      14
    )
    tabs.append(t)
  }
  tabs.querySelector('.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  $('pin').classList.toggle('sel', prefs.stars.includes(path))
  const c = $('crumb')
  c.replaceChildren()
  for (const s of path.split('/').slice(0, -1)) c.append(el('span', '', s), el('em', '', '/'))
  const label = el('b', '', title(path))
  label.onclick = (e) => {
    e.stopPropagation()
    rename(path, false, label)
  }
  c.append(label)
  $('pageTitle').textContent = title(path)
}
async function go(id, direction = 0) {
  await settled()
  if (pendingRename) await pendingRename
  if (switching || busy() || !exists(id)) return
  nextFolder = undefined
  switching = true
  const last = path
  try {
    if (last !== id) {
      finish()
      view.inert = true
      await load(id)
      if (direction) (direction === -1 ? previous : next).pop()
      if (last && exists(last)) (direction === -1 ? next : previous).push(last)
      if (!direction) next.length = 0
      prefs.current = id
      reset()
    }
    if (!prefs.tabs.includes(id)) prefs.tabs.push(id)
    renderNav()
    remember()
    if (innerWidth < 961) side(false)
  } finally {
    switching = false
    view.inert = false
  }
}
function closeTab(id) {
  if (prefs.tabs.length === 1) {
    toast('Keep at least one tab open.')
    return
  }
  const index = prefs.tabs.indexOf(id)
  prefs.tabs.splice(index, 1)
  if (id === path) return go(prefs.tabs[index] || prefs.tabs.at(-1))
  renderNav()
  remember()
}
function newPage(dir = nextFolder ?? parent(path)) {
  newEntry(dir, false)
}
function newFolder(dir = '') {
  newEntry(dir, true)
}
let creating
function newEntry(dir, folder) {
  if (creating || switching || busy() || pendingRename || $('inlineName')) return
  if (document.body.classList.contains('focus')) focus()
  side(true)
  if (dir && !library.folders.includes(dir)) dir = parent(path)
  reveal(join(dir, 'Untitled'))
  const names = new Set((folder ? library.folders : library.pages).map((id) => id.toLowerCase()))
  let name = 'Untitled',
    i = 1
  while (names.has(join(dir, name).toLowerCase())) name = 'Untitled ' + i++
  const row = el('div', folder ? 'row' : 'row page'),
    label = el('span', '', name)
  if (folder) row.append(icon('ChevronRight', 15))
  row.append(label)
  tree({ dir, row })
  rename(join(dir, name), folder, label, true)
  row.scrollIntoView({ block: 'nearest' })
}
async function createEntry(id, folder) {
  if (folder) {
    await host('folder', { path: id })
    library.folders.push(id)
    window.dispatchEvent(new CustomEvent('notebookCreated', { detail: { path: id, folder: true } }))
    nextFolder = id
    reveal(id)
    tree()
  } else {
    await create(id)
    reveal(id)
    await go(id)
  }
}

async function move(id, to, folder = false) {
  await settled()
  if (to === id) return
  await flush()
  await host('move', { path: id, to, folder })
  relocate(id, to, folder)
  await scan()
  reveal(to)
  renderNav()
}
let pendingRename
function rename(id = path, folder = false, label = $('crumb').querySelector('b'), draft = false) {
  if (!label?.isConnected || pendingRename || switching || busy() || $('inlineName')) return
  if (!label.getClientRects().length) label = $('pageTitle')
  const input = el('input')
  input.id = 'inlineName'
  input.setAttribute('aria-label', (draft ? 'New ' : 'Rename ') + (folder ? 'folder' : 'page'))
  input.value = title(id)
  input.maxLength = 100
  input.spellcheck = false
  if (label.id === 'pageTitle') input.style.width = label.offsetWidth + 'px'
  label.hidden = true
  label.after(input)
  function close() {
    input.onblur = null
    input.remove()
    label.hidden = false
    if (draft && label.isConnected) label.parentElement.remove()
  }
  function save() {
    if (input.readOnly) return
    const name = input.value.trim()
    if (!name || (!draft && name === title(id))) return close()
    if (/[\\/]/.test(name)) {
      toast('Enter a valid name.')
      input.focus()
      return
    }
    input.readOnly = true
    const to = join(parent(id), name)
    const task = (draft ? createEntry(to, folder) : move(id, to, folder))
      .then(close)
      .catch((err) => {
        toast(err.message)
        input.readOnly = false
        if (input.isConnected) {
          input.focus()
          input.select()
        }
      })
      .finally(() => {
        if (draft) creating = null
        else pendingRename = null
      })
    if (draft) creating = task
    else pendingRename = task
  }
  input.onblur = save
  input.onkeydown = (e) => {
    e.stopPropagation()
    if (e.isComposing || input.readOnly) return
    if (e.isComposing) return
    if (e.key === 'Escape' || e.key === 'Enter') {
      e.preventDefault()
      if (e.key === 'Escape') close()
      else save()
    }
  }
  for (const event of ['click', 'dblclick', 'contextmenu'])
    input.addEventListener(event, (e) => e.stopPropagation())
  input.focus()
  input.select()
}
function star(id) {
  prefs.stars = prefs.stars.includes(id) ? prefs.stars.filter((p) => p !== id) : [...prefs.stars, id]
  renderNav()
  remember()
}
function remove(id, folder = false) {
  const { body, submit } = modal(folder ? 'Delete empty folder' : 'Delete page')
  body.append(
    el(
      'p',
      '',
      folder ? 'Delete empty folder “' + id + '”?' : 'Move “' + id + '.wnote” to ' + (isIPad || isMac ? 'Recently Deleted?' : 'the Recycle Bin?')
    )
  )
  if (!folder && devices().some(cfg => cfg.links.some(l => l.path === id)))
    body.append(el('p', '', 'Sync will stop for this page. Other devices keep their copies.'))
  submit(
    'Delete',
    async () => {
      await flush()
      await settled()
      await host('trash', { path: id, folder })
      window.dispatchEvent(new CustomEvent('notebookTrash', { detail: id }))
      if (folder) {
        await scan()
        tree()
        return
      }
      if (id === path) unload()
      await scan()
      for (const k of ['tabs', 'stars']) prefs[k] = prefs[k].filter(exists)
      delete prefs.positions[id]
      delete prefs.horizontal[id]
      for (const stack of [previous, next])
        for (let i = stack.length - 1; i >= 0; i--) if (!exists(stack[i])) stack.splice(i, 1)
      if (!library.pages.length) await create('New page')
      await go(path || prefs.tabs.at(-1) || library.pages[0])
    },
    true
  )
}
function pageMenu(b, id, pos) {
  const linked = devices().some(cfg => cfg.links.some(l => l.path === id))
  const syncLabel = id === path || devices().filter(cfg => cfg.peer).length !== 1 ? 'Wi-Fi sync…' :
    linked ? 'Stop syncing this page…' : 'Share via Wi-Fi…'
  menu(
    b,
    [
      [
        'Rename',
        () => rename(id, false, b.querySelector('span') || undefined),
        'SquarePen',
        false,
        isIPad || id !== path ? '' : 'F2',
      ],
      [prefs.stars.includes(id) ? 'Remove bookmark' : 'Bookmark', () => star(id), 'Bookmark'],
      [
        'Move to…',
        () =>
          menu(
            b,
            ['', ...library.folders].map((f) => [
              f || 'WhyNote',
              () => move(id, join(f, title(id))),
              'Folder',
              f === parent(id),
            ]),
            pos
          ),
        'FolderInput',
      ],
      [syncLabel, () => pageSync(id), 'Wifi'],
      ['Save a copy', () => {
        if (id === path) finish()
        const name = title(uniquePath(id, library.pages))
        promptName('Save a copy', name, async n => {
          const to = join(parent(id), n)
          await settled()
          await copyPage(to, id)
          await go(to)
        })
      }, 'Copy'],
      ...(isIPad ? [['Share .wnote…', async () => {
        if (id === path) { finish(); await flush() }
        await host('sharePage', { path: id })
      }, 'FileDown']] : []),
      ['Export PDF', () => exportPage(id), 'FileDown'],
      ...(b.classList.contains('tab') && prefs.tabs.length > 1
        ? [['Close tab', () => closeTab(id), 'X']] : []),
      null,
      ['Delete page', () => remove(id), 'Trash2'],
    ],
    pos
  )
}
function filter() {
  side(true)
  starred = false
  $('search').hidden = false
  $('search').focus()
  tree()
}
function browse() {
  const add = (container, id, label, name, fn, size) => {
    const b = button($(container), label, name, fn, size)
    b.id = id
    return b
  }
  add('railTop', 'collapse', 'Hide sidebar', 'PanelLeft', () => side(false))
  add('railTop', 'files', 'All pages', 'FolderOpen', () => {
    reveal(path)
    tree()
  })
  add('railTop', 'find', 'Search pages · Ctrl+K', 'Search', filter)
  add('railTop', 'stars', 'Bookmark', 'Bookmark', () => {
    starred = !starred
    tree()
  })
  add('railTop', 'import', 'Import .wnote', 'FileInput', () => $('openPage').click())
  add('rail', 'railNew', 'New page', 'FilePenLine', () => newPage())
  add('rail', 'railImg', 'Insert image', 'ImagePlus', () => $('addImage').click())
  add('rail', 'railPaper', 'Paper', 'NotebookPen', () => settings('Paper'))
  add('rail', 'railPdf', 'Export PDF', 'FileDown', exportDialog)
  if (!isIPad) add('rail', 'railDir', 'Open notes folder', 'FolderOpen', () => host('notes'))
  add('actions', 'new', 'New page · Ctrl+Enter', 'SquarePen', () => newPage())
  add('actions', 'newFolder', 'New folder', 'FolderPlus', () => newFolder())
  add('actions', 'sort', 'Sort by name', 'ArrowDownAZ', () => {
    reverse = !reverse
    tree()
  })
  add('actions', 'fold', 'Collapse / expand all', 'ChevronsDownUp', () => {
    prefs.folded = prefs.folded.length ? [] : [...library.folders]
    tree()
    remember()
  })
  const footer = $('brand').parentElement
  button(footer, 'Shortcuts', 'CircleHelp', () => settings('Shortcuts'), 16)
  button(footer, 'Settings · Ctrl+,', 'Settings', () => settings(), 16).id = 'settings'
  $('top').prepend(add('top', 'reopen', 'Show sidebar', 'PanelLeft', () => side(true)))
  $('drag').before(add('top', 'plus', 'New page', 'Plus', () => newPage()))
  for (let [id, label, symbol] of [
    ['min', 'Minimize', 'Minus'],
    ['max', 'Maximize / restore', 'Square'],
    ['close', 'Close', 'X'],
  ])
    add('system', id, label, symbol, () => host(id), 15)

  const back = add('path', 'back', 'Back', 'ArrowLeft', () => go(previous.at(-1), -1))
  const forward = add('path', 'forward', 'Forward', 'ArrowRight', () => go(next.at(-1), 1))
  $('path').prepend(back, forward)
  $('crumb').ondblclick = () => rename()
  $('pageTitle').onclick = () => rename(path, false, $('pageTitle'))
  $('tree').oncontextmenu = e => {
    if (e.target.closest('.row, input, button')) return
    e.preventDefault()
    menu($('tree'), [
      ['New page', () => newPage(''), 'FilePlus'],
      ['New folder', () => newFolder(''), 'FolderPlus'],
    ], e)
  }
  add('path', 'wifi', 'Wi-Fi sync', 'Wifi', () => wifi())
  add('path', 'pin', 'Bookmark page', 'Bookmark', () => star(path))
  add('path', 'more', 'Page options', 'EllipsisVertical', () => pageMenu($('more'), path))
  $('search').oninput = () => tree()
  const grip = $('grip')
  const resize = (w) =>
    document.body.style.setProperty('--sidebar', Math.max(220, Math.min(w, innerWidth * 0.48)) + 'px')
  if (prefs.sidebar) resize(prefs.sidebar)
  grip.onpointerdown = (e) => grip.setPointerCapture(e.pointerId)
  grip.onpointermove = (e) => {
    if (grip.hasPointerCapture(e.pointerId)) {
      resize(e.clientX)
      prefs.sidebar = e.clientX
      remember()
    }
  }
  side(sideVisible)
}
async function importNote(file) {
  if (!file) return
  if (file.size > 110 * 1024 * 1024) throw Error('This file is too large.')
  const reader = new FileReader()
  reader.onload = async () => {
    const data = validate(await host('import', { bytes: reader.result.split(',')[1] }))
    importCopy(file.name.replace(/\.wnote$/i, ''), data, new Date(file.lastModified).toISOString())
  }
  reader.readAsDataURL(file)
}
function importCopy(name, data, date) {
  data.doc.id = crypto.randomUUID()
  if (!Number.isFinite(Date.parse(data.doc.createdAt)))
    data.doc.createdAt = date || new Date().toISOString()
  promptName(
    'Import a copy into Notes',
    name,
    async (id) => {
      await create(id, data)
      reveal(id)
      await go(id)
    },
    'Import'
  )
}
let opening = Promise.resolve()
async function idle() {
  while (switching || busy() || $('dialog').open)
    await new Promise((resolve) => setTimeout(resolve, 90))
}
window.addEventListener('openPage', () => {
  opening = opening
    .then(async () => {
      const request = await host('openPage')
      await idle()
      if (request.page) {
        await scan()
        const id = library.pages.find((p) => p.toLowerCase() === request.page.toLowerCase())
        if (!id) throw Error('Page not found in Notes.')
        await idle()
        reveal(id)
        await go(id)
      } else importCopy(request.name, validate(request.data), request.data.createdAt)
    })
    .catch((e) => toast(e.message))
})

$('openPage').onchange = (e) => {
  importNote(e.target.files[0])
  e.target.value = ''
}
$('addImage').onchange = (e) => {
  addImage(e.target.files[0])
  e.target.value = ''
}
document.addEventListener('paste', (e) => {
  if ($('dialog').open || ['input', 'textarea'].includes(e.target.localName) || switching || busy())
    return
  if (pasteSelection(e)) return
  const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'))
  if (file) {
    e.preventDefault()
    addImage(file)
  }
})
window.ondragover = (e) => e.preventDefault()
window.ondrop = (e) => {
  e.preventDefault()
  if ($('dialog').open) return
  const f = e.dataTransfer.files[0]
  if (f?.name.toLowerCase().endsWith('.wnote')) importNote(f)
  else if (f?.type.startsWith('image/')) addImage(f)
}
window.oncontextmenu = (e) => {
  if (!['textarea', 'input'].includes(e.target.localName)) e.preventDefault()
}
window.onkeydown = (e) => {
  if ($('dialog').open || busy() || switching || e.isComposing) return
  const k = e.key.toLowerCase()
  if (k === 'escape') {
    if (!$('popup').hidden) return hide()
    hide()
    if (!$('search').hidden) {
      reveal(path)
      tree()
      return
    }
    if (document.body.classList.contains('focus')) focus()
    if (innerWidth <= 960) side(false)
    choose('select')
    return
  }
  if (['input', 'textarea'].includes(e.target.localName)) return
  let fn
  if (e.ctrlKey || e.metaKey)
    fn = {
      x: selection.size ? () => copySelection(true) : null,
      c: selection.size ? () => copySelection(false) : null,
      z: () => step(!e.shiftKey),
      y: () => step(false),
      s: flush,
      p: exportDialog,
      k: filter,
      enter: () => newPage(),
      ',': () => settings(),
      b: () => side(!sideVisible),
    }[k]
  else if (!e.altKey) {
    const type = {
      v: 'select',
      q: 'lasso',
      p: 'pen',
      e: 'erase',
      t: e.shiftKey ? 'text' : 'ruled',
      h: 'mark',
      l: 'line',
    }[k]
    fn = type ? () => choose(type) : { delete: removeSelection, backspace: isMac ? removeSelection : null, f2: () => rename(), f11: focus }[k]
  }
  if (fn) {
    e.preventDefault()
    hide()
    fn()
  }
}
async function saveWorkspace() {
  if ($('dialog').open && $('dialogTop').lastChild.disabled)
    throw Error('Please wait for the current task to finish.')
  $('inlineName')?.blur()
  if (creating) await creating
  if (pendingRename) await pendingRename
  await settled()
  finish()
  await flush()
  await syncPrefs()
}
window.whyNoteSave = saveWorkspace
window.addEventListener('flush', async () => {
  try {
    await saveWorkspace()
    host('exit')
  } catch (e) {
    host('stay')
    toast(e.message)
  }
})
async function start() {
  const saved = await scan()
  if (saved) Object.assign(prefs, saved)
  prefs.smoothing = 'strong'
  // Convert saved percentages once while retaining the physical document scale.
  if (saved && !saved.mode) {
    if (saved.zoom && saved.zoom !== 'fit')
      prefs.zoom = Math.round((parseFloat(saved.zoom) * 100) / 75) + '%'
    for (const id of Object.keys(prefs.positions))
      if (prefs.positions[id] > 0) prefs.positions[id] += HEAD
    prefs.theme = 'Default'
    prefs.mode = 'dark'
  }
  delete prefs.guide
  // Preserve user-entered colours, excluding the five built-in legacy samples.
  const oldSamples = ['#a37a61', '#859948', '#708aa1', '#966e88', '#719694']
  const savedColors = saved?.favourites ?? saved?.recent?.filter?.((c) => !oldSamples.includes(c))
  prefs.favourites = Array.isArray(savedColors)
    ? [...new Set(savedColors.filter((c) => /^#[a-f0-9]{6}$/i.test(c)).map((c) => c.toLowerCase()))]
    : []
  delete prefs.recent
  appearance()
  browse()
  tools()
  if (
    !saved &&
    innerWidth - ($('reopen').hidden ? document.querySelector('aside').offsetWidth : 0) < 1070
  )
    prefs.zoom = 'fit'
  if (!library.pages.length) {
    if (!saved && !library.folders.length) {
      await host('folder', { path: 'Notebook' })
      library.folders.push('Notebook')
      await create('Notebook/Example', await example())
      await create('Notebook/Scratchpad')
      prefs.tabs = [...library.pages]
    } else await create('New page')
  }
  prefs.tabs = prefs.tabs.filter(exists)
  prefs.stars = prefs.stars.filter(exists)
  const first = exists(prefs.current) ? prefs.current : library.pages[0]
  try {
    await go(first)
  } catch (e) {
    const id = 'Scratchpad ' + Date.now()
    await create(id)
    await go(id)
    toast('Could not open ' + first + ' · ' + e.message)
  }
  await host('ready')
  if (!isIPad) {
    const { autoCheck } = await import('./updates.js')
    autoCheck(() => settings('Updates'))
  }
  setupWifi({
    open: go, refresh: renderNav,
    blocked: () => document.body.inert || switching || !!pendingRename || !!creating,
  })
}
start().catch((e) => {
  console.error(e)
  $('saveState').textContent = e.message
  toast(e.message)
})
