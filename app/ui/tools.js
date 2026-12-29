import { palette, paperColor, updateInk } from './colors.js'
import {
  $,
  el,
  button,
  options,
  popup,
  hover,
  hide,
  modal,
  choice,
  segments,
  toggle,
  host,
  icon,
  isIPad,
  isMac,
} from './ui.js'
import { prefs, doc, remember, library } from './store.js'
import {
  choose,
  setRuling,
  tool,
  layout,
  sheetStyle,
  paperStyle,
  step,
  canUndo,
  canRedo,
} from './drawing.js'
import { exportDialog } from './pdf.js'
import { updatePanel, versionLabel } from './updates.js'
const themes = ['Default', 'Typewriter', 'Crimson', 'Lavender']
export function appearance() {
  document.body.dataset.theme = prefs.theme
  document.body.dataset.mode = prefs.mode
  host('frame', { color: getComputedStyle(document.body).getPropertyValue('--bg').trim() })
  if (doc) paperStyle()
}
function themePicker(area) {
  const modes = segments(choice(area, 'Mode'), { dark: 'Dark', light: 'Light' }, prefs.mode, (k) => {
    prefs.mode = k
    appearance()
    remember()
    for (const preview of area.querySelectorAll('.swatch')) preview.dataset.mode = k
  })
  modes.firstChild.prepend(icon('Moon', 15))
  modes.lastChild.prepend(icon('Sun', 15))
  const group = choice(area, 'Theme')
  const opts = el('div', 'themes')
  group.classList.add('themeChoice')
  group.append(opts)
  for (const name of themes) {
    const swatch = el('span', 'swatch')
    swatch.dataset.theme = name
    swatch.dataset.mode = prefs.mode
    const b = button(opts, name, null, () => {
      prefs.theme = name
      $('fontInfo').querySelector('small').textContent =
        name === 'Default' ? (isIPad || isMac ? 'System' : 'Segoe UI') : 'iA Writer Quattro S'
      appearance()
      remember()
      for (const x of opts.children) x.setAttribute('aria-pressed', x === b)
    })
    b.replaceChildren(swatch, name, icon('Check', 16))
    b.setAttribute('aria-pressed', name === prefs.theme)
  }
}
const patterns = { lines: 'Ruled', grid: 'Grid', dots: 'Dots', blank: 'Plain' }

const changePaper = setRuling
export function settings(start = 'Appearance') {
  const { body } = modal('Settings', true),
    sections = el('div'),
    area = el('article')
  sections.id = 'categories'
  body.append(sections, area)
  sections.append(el('small', 'caption', 'Preferences'))
  function tab(key) {
    const offset = area.firstChild?.textContent === key ? area.scrollTop : 0
    area.replaceChildren(el('h3', '', key))
    for (const b of sections.querySelectorAll('button'))
      b.classList.toggle('sel', b.textContent === key)
    if (key === 'Appearance') {
      themePicker(area)
      toggle(
        choice(area, 'Writing guide', 'Show the right edge for text and images.'),
        prefs.showGuide,
        (t) => {
          prefs.showGuide = t
          paperStyle()
          remember()
        }
      )
      if (!isIPad) {
        button(choice(area, 'Sidebar width'), 'Reset', null, () => {
          prefs.sidebar = 0
          document.body.style.removeProperty('--sidebar')
          remember()
        })
      }
      choice(
        area,
        'Interface font',
        prefs.theme === 'Default' ? (isIPad || isMac ? 'System' : 'Segoe UI') : 'iA Writer Quattro S'
      ).id = 'fontInfo'
    } else if (key === 'Pen') {
      toggle(
        choice(
          area,
          'Hold to shape',
          'Hold for 0.45 s, then drag to adjust the shape before lifting.'
        ),
        prefs.holdShape,
        (v) => {
          prefs.holdShape = v
          remember()
        }
      )
      if (isIPad) {
        choice(area, 'Write', 'Write on the page or an image. Double-tap Apple Pencil to switch between the eraser and your previous tool.')
        choice(area, 'Navigate', 'Swipe to pan. Pinch to zoom, or double-tap to zoom in and back out.')
        choice(area, 'Move an image', 'In Select, drag with a finger or Apple Pencil. Pull a corner to resize.')
      } else {
        choice(area, 'Move an image', 'Drag to move or pull a corner to resize. Hold Ctrl to ignore guides.')
        choice(area, 'Write over an image', 'Use a stylus or hold Alt while drawing with the mouse.')
      }
    } else if (key === 'Paper') {
      segments(choice(area, 'Pattern'), patterns, doc.paper.pattern, (k) => changePaper('pattern', k))
      segments(
        choice(area, 'Spacing'),
        { 42: 'Narrow', 59: 'Regular', 76: 'Wide' },
        doc.paper.gap,
        (k) => changePaper('gap', Number(k))
      )
      segments(
        choice(area, 'On paper change', 'Only affects text written on lines.'),
        { keep: 'Keep position', align: 'Realign' },
        doc.paper.realign === false ? 'keep' : 'align',
        (k) => changePaper('realign', k === 'align')
      )
      const current = sheetStyle()
      toggle(
        choice(area, 'Follow theme', 'Match the canvas and ruling to the interface.'),
        current.followTheme,
        (on) => {
          changePaper('followTheme', on, !on && doc.paper.followTheme === undefined ? current : undefined)
          tab(key)
        }
      )
      for (const [k, name] of [
        ['paper', 'Page'],
        ['rule', 'Ruling'],
        ['edge', 'Left margin'],
      ]) {
        const row = choice(area, name)
        paperColor(row, name, current[k], (c) => {
          changePaper(k, c, current.followTheme ? { ...current, followTheme: false } : undefined)
          tab(key)
        })
      }
      area.append(el('small', 'caption', 'Applies to this page only. Existing ink keeps its color.'))
    } else if (key === 'Updates') {
      updatePanel(area)
    } else if (key === 'Library') {
      const notes = choice(area, 'Notes', library.notes)
      const deleted = isIPad || isMac
      button(choice(area, deleted ? 'Recently Deleted' : 'Recycle Bin'), 'Open', null, () =>
        deleted ? window.dispatchEvent(new Event('deletedPages')) : host('recycle'))
      const exports = choice(area, 'PDF exports', library.exports)
      if (!isIPad) {
        button(notes, 'Open folder', null, () => host('notes'))
        button(exports, 'Open folder', null, () => host('exports'))
      }
      choice(
        area,
        versionLabel(),
        'Stored locally. Each .wnote includes the ink and images for one page.'
      )
    } else {
      for (const [label, key] of [
        ['New page', 'Ctrl + Enter'],
        ['Search pages', 'Ctrl + K'],
        ['Page and folder options', isIPad ? 'Touch and hold' : 'Right-click or hold'],
        ['Rename', 'F2'],
        ['Undo / redo', 'Ctrl + Z / Ctrl + Y'],
        ['Pen / highlight / erase', 'P / H / E'],
        ['Lasso select', 'Q'],
        ['Select / delete selection', 'V / Delete or Backspace'],
        ['Center selection', 'Ctrl + E'],
        ['Click a line / place free text', 'T / Shift + T'],
        ['Finish typing / cancel', 'Ctrl + Enter / Esc'],
        ['Straight line', 'L or Shift + pen'],
        ...(isIPad
          ? [['Pan', 'One finger'], ['Zoom', 'Pinch'], ['Tool options', 'Tap the active tool']]
          : [
              ['Pan', 'Space + drag'],
              ['Scroll horizontally', 'Shift + scroll'],
              ['Draw on an image with the mouse', 'Alt + drag'],
              ['Zoom', 'Ctrl + scroll'],
            ]),
        ['Cut / copy selection', 'Ctrl + X / Ctrl + C'],
        ['Paste selection or image', 'Ctrl + V'],
        ['Export PDF', 'Ctrl + P'],
        ['Exit focus mode', 'Esc'],
      ])
        choice(area, label).append(el('kbd', '', isIPad || isMac ? key.replaceAll('Ctrl', '⌘') : key))
    }
    area.scrollTop = offset
  }
  for (const [key, symbol] of [
    ['Appearance', 'Palette'],
    ['Paper', 'NotebookPen'],
    ['Pen', 'PenTool'],
    ['Library', 'FolderOpen'],
    ['Shortcuts', 'Keyboard'],
    ...(!isIPad ? [['Updates', 'Refresh']] : []),
  ]) {
    const b = button(sections, key, symbol, () => tab(key))
    b.append(key)
  }
  tab(start)
}

function eraserOptions(p) {
  p.append(el('small', '', 'Eraser'))
  const select = (k) => {
    prefs.eraser = k
    choose('erase')
    remember()
  }
  segments(p, { stroke: 'Whole stroke', partial: 'Partial' }, prefs.eraser, mode => {
    select(mode)
    popup($('erase'), eraserOptions)
  })
  if (prefs.eraser !== 'partial') return
  p.append(el('hr'), el('small', '', 'Partial eraser size'))
  segments(p, { 10: 'Small', 20: 'Medium', 36: 'Large' }, prefs.eraseWidth, (k) => {
    prefs.eraseWidth = Number(k)
    select('partial')
    hide()
  })
}
function weights(p, type) {
  if (type === 'pen') {
    p.append(el('small', '', 'Hold to shape'))
    segments(p, { off: 'Off', on: 'On' }, prefs.holdShape ? 'on' : 'off', (k) => {
      prefs.holdShape = k === 'on'
      remember()
      choose('pen')
    })
    p.append(el('hr'))
  }
  const marker = type === 'mark',
    key = marker ? 'marker' : 'width'
  p.append(el('small', '', marker ? 'Highlighter width' : 'Stroke width'))
  for (const n of marker ? [10, 16, 20, 28, 36] : [1, 2, 3, 4, 6, 9]) {
    const b = button(p, n + ' px', null, () => {
      prefs[key] = n
      remember()
      choose(type)
      hide()
    })
    const sample = el('div', 'weight')
    sample.style.setProperty('--size', (marker ? n / 3 : n) + 'px')
    b.prepend(sample)
    if (prefs[key] === n) b.append(icon('Check', 14))
  }
}
export function focus() {
  const flag = document.body.classList.toggle('focus')
  window.dispatchEvent(new Event('wifiState'))
  $('focus').classList.toggle('sel', flag)
  const label = flag ? 'Exit focus mode · Esc' : 'Focus mode · F11'
  $('focus').dataset.tip = label
  $('focus').setAttribute('aria-label', label)
}
export function tools() {
  const nav = $('toolbar')
  function add(id, title, name, fn, fill) {
    const b = button(nav, title, name, () => {
      hide()
      fn ? fn() : popup(b, fill)
    })
    b.id = id
    if (fill) hover(b, fill)
    return b
  }
  for (const strip of [nav, $('tabs')]) {
    strip.onwheel = (e) => {
      if (
        strip.scrollWidth > strip.clientWidth &&
        !e.ctrlKey &&
        Math.abs(e.deltaY) > Math.abs(e.deltaX)
      ) {
        e.preventDefault()
        hide()
        strip.scrollLeft += e.deltaY
      }
    }
  }
  function group() {
    nav.append(el('span', 'break'))
  }
  add('undo', 'Undo · Ctrl+Z', 'Undo2', () => step(true))
  add('redo', 'Redo · Ctrl+Y', 'Redo2', () => step(false))
  group()
  for (const [type, label, symbol] of [
    ['hand', 'Pan · Space', 'Hand'],
    ['select', 'Select and move · V', 'MousePointer2'],
    ['pen', 'Pen · P', 'PenTool'],
    ['mark', 'Highlight · H', 'Highlighter'],
    ['erase', 'Eraser · E', 'Eraser'],
    ['line', 'Straight line · L', 'MoveUpRight'],
    ['text', 'Text · T', 'Type'],
  ]) {
    const fill =
      type === 'select'
        ? p => options(p, [
            ['Select and move', () => choose('select'), 'MousePointer2', tool === 'select', 'V'],
            ['Lasso select', () => choose('lasso'), 'Lasso', tool === 'lasso', 'Q'],
          ])
        : type === 'text'
        ? (p) =>
            options(p, [
              ['On lines', () => choose('ruled'), 'AlignJustify', tool === 'ruled', 'T'],
              ['Free text', () => choose('text'), 'Type', tool === 'text', 'Shift+T'],
            ])
        : type === 'erase'
          ? eraserOptions
          : ['mark', 'pen', 'line'].includes(type)
            ? (p) => weights(p, type)
            : null
    const b = add(
      type,
      label,
      symbol,
      () => {
        if ((tool === type || (type === 'select' && tool === 'lasso') || (type === 'text' && tool === 'ruled')) && fill) popup(b, fill)
        else choose(type === 'text' ? 'ruled' : type)
      },
      fill
    )
    b.dataset.mode = type
  }
  group()
  const colors = add('colors', 'Ink & highlighter', 'Palette', null, palette)
  colors.classList.add('inkTone')
  colors.onmousedown = (e) => {
    if ($('inlineText')) e.preventDefault()
  }
  group()
  add('image', 'Insert image · Ctrl+V', 'ImagePlus', () => $('addImage').click())
  add('paperOptions', 'Paper', 'NotebookPen', null, (p) =>
    options(p, [
      ...Object.entries(patterns).map(([k, n], i) => [
        n,
        () => changePaper('pattern', k),
        ['AlignJustify', 'Grid3X3', 'Grip', 'Square'][i],
        doc.paper.pattern === k,
      ]),
      null,
      ['Paper settings…', () => settings('Paper'), 'SlidersHorizontal'],
    ])
  )
  add('pdf', 'Export PDF · Ctrl+P', 'FileDown', exportDialog)
  group()
  const zoom = (p) =>
    options(
      p,
      ['fit', '25%', '50%', '75%', '90%', '100%', '110%', '125%', '150%', '200%', '250%'].map((z) => [
        z === 'fit' ? 'Fit content' : z,
        () => layout(z),
        null,
        prefs.zoom === z,
      ])
    )
  const magnify = add('magnify', 'Zoom', 'ZoomIn')
  add('focus', 'Focus mode', 'Maximize', focus)
  const b = button($('status'), '100%', null, null)
  b.id = 'zoom'
  let pendingZoom, source
  function cancelZoom() {
    clearTimeout(pendingZoom)
    source = null
  }
  for (const control of [magnify, b]) {
    control.style.touchAction = 'manipulation'
    control.dataset.tip = 'Zoom · Double-tap for 100%'
    control.onclick = e => {
      hide()
      const reset = source === control
      cancelZoom()
      if (reset) {
        layout('100%')
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
          b.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 180 })
      } else if (!e.detail && !e.pointerType) popup(control, zoom)
      else {
        // Avoid a menu under the second tap, especially near the screen edge.
        source = control
        pendingZoom = setTimeout(() => {
          cancelZoom()
          popup(control, zoom)
        }, 270)
      }
    }
  }
  document.addEventListener('pointerdown', e => {
    if (source && !source.contains(e.target)) cancelZoom()
  }, true)
  window.addEventListener('keydown', cancelZoom, true)
  window.addEventListener('blur', cancelZoom)
  window.addEventListener('tools', () => {
    $('undo').disabled = !canUndo()
    $('redo').disabled = !canRedo()
    const select = $('select'), lasso = tool === 'lasso'
    if (select.dataset.lasso !== String(lasso)) {
      select.dataset.lasso = lasso
      select.replaceChildren(icon(lasso ? 'Lasso' : 'MousePointer2', 17))
      select.dataset.tip = lasso ? 'Lasso select · Q' : 'Select and move · V'
      select.setAttribute('aria-label', select.dataset.tip)
    }
    for (const b of nav.querySelectorAll('[data-mode]')) {
      const active = b.dataset.mode === (tool === 'ruled' ? 'text' : lasso ? 'select' : tool)
      b.classList.toggle('sel', active)
      b.setAttribute('aria-pressed', active)
    }
    $('text').dataset.tip = tool === 'text' ? 'Free text · Shift+T' : 'On lines · T'
    updateInk()
  })
}
