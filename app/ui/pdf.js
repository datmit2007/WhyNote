import { $, el, button, choice, segments, toggle, modal, toast, host, isIPad } from './ui.js'
import { path, doc, title, flush, assets, validate } from './store.js'
import {
  W as minWidth,
  HEAD,
  headingParts,
  contentWidth,
  sheetStyle,
  svg,
  art,
  pageBounds,
  lightSheet,
} from './drawing.js'

export function paginate(items, limit, length, heading = 0) {
  // Prefer a gap between ink rows. Only split objects taller than the printable region.
  let start = 0,
    parts = []
  while (start < length || !parts.length) {
    const room = limit - (start === 0 ? heading : 0)
    let end = start + room
    if (end < length) {
      for (let step = 0; step < 80; step++) {
        const crossing = items.filter((o) => o.y - 6 < end && o.y + o.h + 6 > end)
        if (!crossing.length) break
        const candidate = crossing.reduce((n, o) => Math.min(n, o.y - 8), end)
        if (
          candidate <= start + 16 ||
          (candidate <= start + room * 0.35 && crossing.some((o) => o.h + 16 >= room))
        ) {
          end = start + room
          break
        }
        end = candidate
      }
    }
    parts.push([start, end])
    start = end
    if (parts.length > 500) throw Error('This export exceeds 500 PDF sheets.')
  }
  return parts
}
export function exportDialog() {
  return previewPage(path, doc, assets)
}
// The selected sidebar page need not be the active editor. Keep the preview
// tied to its own document, media and dimensions even if a sync arrives.
export async function exportPage(id) {
  if (id === path) return exportDialog()
  const data = validate(await host('read', { path: id }))
  previewPage(id, data.doc, data.assets, data.createdAt)
}
function previewPage(id, page, files, createdAt) {
  const { body, submit } = modal('Export PDF', true)
  const preview = el('div'),
    settings = el('article'),
    pager = el('div'),
    counter = el('span'),
    name = el('input')
  preview.id = 'pdfView'
  pager.id = 'pager'
  body.append(preview, settings)
  let white = true,
    rules = true,
    width = 210,
    height = 297,
    index = 0,
    breaks
  const bounds = pageBounds(page.items)
  const W = contentWidth(bounds.rightmost)
  const paper = sheetStyle(page.paper)
  const light = lightSheet(paper)
  const margin = 10
  const units = () => W / (width - 2 * margin)
  function sheet(i) {
    const ratio = units(),
      w = width * ratio,
      h = height * ratio,
      pad = margin * ratio
    const [start, end] = breaks[i],
      cap = end - start
    const output = svg('svg', {
      viewBox: '0 0 ' + w + ' ' + h,
      width: width + 'mm',
      height: height + 'mm',
    })
    output.append(svg('rect', { width: w, height: h, fill: white ? '#ffffff' : paper.paper }))
    if (i === 0) {
      const fg = white ? '#171717' : light ? '#202020' : '#eeeeee'
      const text = (y, size, label, alpha = 1) => {
        const node = svg('text', {
          x: pad + 41,
          y: pad + y,
          fill: fg,
          'font-size': size,
          'font-family': getComputedStyle($('pageTitle')).fontFamily,
          opacity: alpha,
        })
        node.textContent = label
        output.append(node)
      }
      const label = title(id)
      text(46, 24, label.length > 59 ? label.slice(0, 57) + '…' : label)
      output.append(
        svg('path', { d: 'M' + (pad + 41) + ' ' + (pad + 58) + 'h285', stroke: fg, opacity: 0.32 })
      )
      text(79, 13, headingParts(page.createdAt || createdAt || null).join('     '), 0.75)
    }
    const frame = svg('svg', {
      x: pad,
      y: pad + (i === 0 ? HEAD : 0),
      width: W,
      height: cap,
      viewBox: '0 ' + start + ' ' + W + ' ' + cap,
      overflow: 'hidden',
    })
    output.append(frame)
    if (rules && paper.pattern !== 'blank') {
      const step = paper.gap / (paper.pattern === 'lines' ? 1 : 2),
        tone = white ? '#d6e1eb' : paper.rule
      let d = ''
      const y0 = Math.ceil((start - 21) / step) * step + 21
      if (paper.pattern === 'dots') {
        // Tiling avoids creating millions of separate dots on a very wide page.
        const id = 'dots-' + crypto.randomUUID()
        const dots = svg('pattern', { id, patternUnits: 'userSpaceOnUse', width: step, height: step })
        dots.append(svg('circle', { cx: step / 2, cy: step / 2, r: 1.35, fill: tone }))
        frame.append(dots, svg('rect', { y: start, width: W, height: cap, fill: 'url(#' + id + ')' }))
      } else {
        for (let y = y0; y <= end; y += step) d += 'M0 ' + y + 'H' + W
        if (paper.pattern === 'grid')
          for (let x = 11; x < W; x += step) d += 'M' + x + ' ' + start + 'V' + end
        frame.append(svg('path', { d, stroke: tone, fill: 'none' }))
      }
      frame.append(
        svg('path', { d: 'M40 ' + start + 'V' + end, stroke: white ? '#e4b7b3' : paper.edge })
      )
    }
    for (const o of page.items)
      if (o.y + o.h + 25 >= start && o.y - 25 < end) frame.append(art(o, white, files, light))
    return output
  }
  function update() {
    breaks = paginate(page.items, (height - 2 * margin) * units(), bounds.lowest, HEAD)
    index = Math.min(index, breaks.length - 1)
    preview.replaceChildren(sheet(index), pager)
    counter.textContent = index + 1 + ' / ' + breaks.length
    prev.disabled = index === 0
    next.disabled = index === breaks.length - 1
  }
  const prev = button(pager, 'Previous sheet', 'ChevronLeft', () => {
    index--
    update()
  })
  pager.append(counter)
  const next = button(pager, 'Next sheet', 'ChevronRight', () => {
    index++
    update()
  })
  settings.append(el('h3', '', 'PDF file'))
  name.type = 'text'
  name.maxLength = 95
  name.value = title(id)
  name.setAttribute('aria-label', 'File name')
  const field = el('div', 'choice')
  field.append(name, el('span', '', '.pdf'))
  settings.append(field)
  segments(choice(settings, 'Size'), { A4: 'A4', A5: 'A5', Letter: 'Letter' }, 'A4', (k) => {
    ;[width, height] = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] }[k]
    update()
  })
  segments(choice(settings, 'Background'), { white: 'White', paper: 'As on screen' }, 'white', (k) => {
    white = k === 'white'
    update()
  })
  toggle(choice(settings, 'Include ruling'), rules, (on) => {
    rules = on
    update()
  })
  if (W > minWidth)
    choice(settings, 'Wide canvas', 'The full width of your notes will fit on each sheet.')
  choice(settings, 'Save to', 'Exports / Existing files are never overwritten.')
  update()
  submit('Export PDF', async () => {
    if (id === path) await flush()
    const file = name.value.trim().replace(/\.pdf$/i, '')
    if (!file || /[\\/]/.test(file)) throw Error('Enter a valid file name.')
    const css = el('style', '', '@page {size:' + width + 'mm ' + height + 'mm;margin:0}')
    const print = $('print')
    try {
      document.head.append(css)
      for (let i = 0; i < breaks.length; i++) print.append(sheet(i))
      await document.fonts.ready
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const done = await host('pdf', { name: file, w: width, h: height })
      if (isIPad) toast('Exported ' + done, 'Share', () => host('sharePDF', { name: done }))
      else toast('Exported ' + done, 'Open folder', () => host('exports'))
    } finally {
      print.replaceChildren()
      css.remove()
    }
  })
}
