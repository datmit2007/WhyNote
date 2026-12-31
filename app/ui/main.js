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
  centerSelection,
  choose,
  finish,
  busy,
  addImage,
} from './drawing.js'
import { tools, settings, focus, appearance } from './tools.js'
import { exportDialog, exportPage } from './pdf.js'
import { example } from './sample.js'
import { renderTree, bindPress } from './tree.js'
import { wifi, setupWifi, pageSync } from './wifi.js'
import { mapped, uniquePath, sharedScope, under, samePath, safePath } from './links.js'
import { settled, devices, fileTask, changed as syncChanged } from './syncFiles.js'
import { copySelection, pasteSelection } from './clipboard.js'

let starred = false,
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
const exists = (id) => library.pages.includes(id)
let sideMotion, pageMotion
function side(on) {
  const panel = document.querySelector('aside')
  const animate = on !== sideVisible && !matchMedia('(prefers-reduced-motion: reduce)').matches
  sideVisible = on
  $('reopen').hidden = on
  if (on) window.dispatchEvent(new Event('wifiState'))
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
  const timing = { duration: isIPad ? 185 : 160, easing: 'cubic-bezier(.22,.75,.25,1)' }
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
  renderTree({ starred, go, newPage, newFolder, rename, remove, pageMenu, moveMenu, moveEntry, tree }, draft)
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

function moveMenu(row, id, folder, pos) {
  const targets = ['', ...library.folders].filter(dir => !folder || (dir !== id && !under(dir, id)))
  menu(row, targets.map(dir => [
    dir || 'WhyNote', () => moveEntry(id, dir, folder), 'Folder', dir === parent(id),
  ]), pos)
}

async function moveEntry(id, dir, folder) {
  if (dir === parent(id) || (folder && (dir === id || under(dir, id)))) return
  const to = join(dir, title(id))
  const list = folder ? library.folders : library.pages
  if (list.some(p => samePath(p, to))) return toast('That name is already in use here.')
  try {
    safePath(to)
    if (folder) for (const child of [...library.pages, ...library.folders])
      if (under(child, id)) safePath(mapped(child, id, to, true))
    const affected = devices().some(cfg => {
      if (!cfg.peer || sharedScope(cfg, to)) return false
      const scope = sharedScope(cfg, id, folder)
      if (scope?.kind === 'folder' && !cfg.rules.some(rule => folder && rule.root === id)) return true
      return cfg.links.some(link => {
        if (folder ? !under(link.path, id) : link.path !== id) return false
        const remote = link.remoteScope
        return remote?.kind === 'folder' && !(remote.root && (under(to, remote.root) ||
          (folder && (remote.root === id || under(remote.root, id)))))
      })
    })
    if (!affected) return await move(id, to, folder)
    confirmMove(id, to, folder)
  } catch (error) { toast(error.message) }
}

function confirmMove(id, to, folder) {
  const includes = p => folder ? under(p, id) : p === id
  const recipients = devices().filter(c => c.peer && (sharedScope(c, id, folder) || sharedScope(c, to) ||
    c.links.some(l => includes(l.path)) || c.future.some(e => !e.folder && includes(e.path))))
  const { body, submit } = modal('Move outside the shared folder?')
  body.append(el('p', '', '“' + title(id) + '” is shared with ' + recipients.map(c => c.name).join(', ') +
    '. Stop syncing with all devices to keep future edits here. Other devices keep their copies.'))
  let localOnly = false
  const keep = submit('Keep syncing', async () => {
    stop.disabled = true
    try { await move(id, to, folder, localOnly) }
    finally { stop.disabled = localOnly = false }
  })
  const stop = button(keep.parentElement, 'Stop syncing', null, () => {
    localOnly = true
    keep.click()
  })
  keep.before(stop)
}
async function move(id, to, folder = false, stop = false) {
  await settled()
  if (to === id) return
  await flush()
  const apply = async () => {
    await host('move', { path: id, to, folder })
    if (stop) {
      if (folder) for (const cfg of devices()) {
        cfg.rules = cfg.rules.filter(rule => rule.root !== id && !under(rule.root, id))
        cfg.future = cfg.future.filter(e => !(e.folder && e.path === id) && !under(e.path, id))
        cfg.folderMoves = cfg.folderMoves.filter(m => m.to !== id && !under(m.to, id))
      }
      for (const path of folder ? library.pages.filter(p => under(p, id)) : [id]) {
        const detail = { path, to: mapped(path, id, to, folder) }
        window.dispatchEvent(new CustomEvent('stopPage', { detail }))
      }
    }
    relocate(id, to, folder, false, stop)
  }
  if ($('inlineName')) await apply()
  else await fileTask(apply)
  if (stop) await syncPrefs()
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
async function restorePage(record) {
  try {
    await settled()
    const id = uniqueRecovery(record.path)
    await fileTask(async () => {
      await host('restorePage', { key: record.key, path: id })
      for (const cfg of devices()) if (!cfg.exclude.includes(id)) cfg.exclude.push(id)
      syncChanged()
      await syncPrefs()
      await scan()
    })
    $('dialog').close()
    reveal(id)
    await go(id)
    toast('Restored locally · ' + id)
  } catch (e) { toast(e.message) }
}
function uniqueRecovery(id) {
  return exists(id) ? uniquePath(id, library.pages) : id
}
window.addEventListener('deletedPages', async () => {
  const { body } = modal('Recently Deleted')
  const records = await host('deletedPages')
  body.append(el('p', '', records.length ? 'Restore a local copy. Existing pages stay in place.' : 'No deleted pages.'))
  for (const item of records) {
    const row = el('div', 'choice')
    const caption = el('span', '', item.path)
    caption.append(el('small', '', new Date(item.date).toLocaleString()))
    row.append(caption)
    button(row, 'Restore', null, () => restorePage(item))
    body.append(row)
  }
})
async function afterDelete(id, remote = false) {
  if (id === path) unload()
  for (const k of ['tabs', 'stars']) prefs[k] = prefs[k].filter(exists)
  delete prefs.positions[id]
  delete prefs.horizontal[id]
  for (const stack of [previous, next])
    for (let i = stack.length - 1; i >= 0; i--) if (!exists(stack[i])) stack.splice(i, 1)
  if (!library.pages.length) {
    await create('New page', undefined, false)
    for (const cfg of devices()) if (!cfg.exclude.includes('New page')) cfg.exclude.push('New page')
  }
  if (remote && path) renderNav()
  else await go(path || prefs.tabs.at(-1) || library.pages[0])
  await syncPrefs()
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
  const linked = devices().filter(cfg => cfg.peer && cfg.links.some(l => l.path === id))
  let propagate = false
  if (!folder && linked.length) {
    propagate = true
    const label = el('label', 'deleteEverywhere')
    const check = el('input')
    check.type = 'checkbox'
    check.checked = true
    check.onchange = () => { propagate = check.checked }
    label.append(check, el('span', '', 'Also delete on synced devices'))
    body.append(label, el('small', '', linked.map(c => c.name).join(', ') + ' · Applies on the next sync.'))
  }
  if (folder && devices().some(cfg => cfg.peer && (cfg.incomingNotebook || cfg.peerFolders.includes(id) || sharedScope(cfg, id, true))))
    body.append(el('p', '', 'Remove here only. It will reappear if a shared page needs it.'))
  submit(
    'Delete',
    async () => {
      await flush()
      await settled()
      const key = await fileTask(async () => {
        const shared = !folder && devices().flatMap(c => c.links).find(l => l.path === id)
        const deleted = await host('trash', { path: id, folder, ...(shared ? { expectedID: shared.id } : {}) })
        window.dispatchEvent(new CustomEvent('notebookTrash', { detail: { path: id, folder, propagate } }))
        await scan()
        return deleted
      })
      if (folder) {
        await syncPrefs()
        tree()
        return
      }
      await afterDelete(id)
      if (isIPad || isMac) toast('Page deleted', 'Undo', () => restorePage({ key, path: id }))
      else toast('Page moved to Recycle Bin', 'Open', () => host('recycle'))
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
        'Open in new tab', () => go(id), 'Plus',
      ],
      [
        'Rename',
        () => rename(id, false, b.querySelector('span') || undefined),
        'SquarePen',
        false,
        isIPad || id !== path ? '' : 'F2',
      ],
      [prefs.stars.includes(id) ? 'Remove bookmark' : 'Bookmark', () => star(id), 'Bookmark'],
      ['Move to…', () => moveMenu(b, id, false, pos), 'FolderInput'],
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
      ...(id === path && innerWidth <= 960 ? [
        ['Insert image', () => $('addImage').click(), 'ImagePlus'],
        ['Paper settings…', () => settings('Paper'), 'NotebookPen'],
      ] : []),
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
  add('rail', 'railImg', 'Insert image', 'ImagePlus', () => $('addImage').click())
  add('rail', 'railPaper', 'Paper', 'NotebookPen', () => settings('Paper'))
  add('rail', 'railPdf', 'Export PDF', 'FileDown', exportDialog)
  if (!isIPad) add('rail', 'railDir', 'Open notes folder', 'FolderOpen', () => host('notes'))
  add('actions', 'new', 'New page · Ctrl+Enter', 'SquarePen', () => newPage())
  add('actions', 'newFolder', 'New folder', 'FolderPlus', () => newFolder())
  add('actions', 'sort', 'Sort pages', 'ArrowDownAZ', () => {
    const choices = [['name', 'Name · A to Z'], ['reverse', 'Name · Z to A'],
      ['newest', 'Date created · Newest first'], ['oldest', 'Date created · Oldest first']]
    menu($('sort'), choices.map(([key, label]) => [label, () => {
      prefs.sortPages = key
      remember()
      tree()
    }, null, key === (prefs.sortPages || 'name')]))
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
      e: selection.size ? centerSelection : null,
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
    fn = type ? () => choose(type) : { delete: removeSelection, backspace: selection.size ? removeSelection : null, f2: () => rename(), f11: focus }[k]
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
  delete prefs.smoothing
  delete prefs.checkUpdates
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
    autoCheck(() => !busy() && !switching && !pendingRename && !creating && !$('inlineName') && !$('inlineText'))
  }
  setupWifi({
    open: go, refresh: renderNav, afterDelete,
    blocked: () => document.body.inert || switching || !!pendingRename || !!creating,
  })
}
start().catch((e) => {
  console.error(e)
  $('saveState').textContent = e.message
  toast(e.message)
})
