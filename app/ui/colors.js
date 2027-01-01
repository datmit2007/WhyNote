import { $, el, button, hide, fitPalette, segments, icon } from './ui.js'
import { prefs, remember } from './store.js'
import { tool, choose, inkColor } from './drawing.js'

const samples = {
  pen: [
    '#f4eee5',
    '#c5b8a1',
    '#a6b3c2',
    '#64616a',
    '#212121',
    '#fd637e',
    '#ff9b53',
    '#ffdc6b',
    '#8add8d',
    '#66dfc5',
    '#61baff',
    '#7c92ff',
    '#bd98f7',
    '#ff69b2',
    '#ba805e',
  ],
  mark: [
    '#fff289',
    '#d5fda7',
    '#a0f5ca',
    '#aafdf7',
    '#ffc3fa',
    '#cacaff',
    '#4fafff',
    '#ff5656',
    '#e4b81c',
    '#a364ea',
  ],
}
export function parseColor(raw) {
  const text = raw.trim()
  if (/^#?(?:[\da-f]{3}|[\da-f]{6})$/i.test(text)) {
    const hex = text.replace('#', '').toLowerCase()
    return '#' + (hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex)
  }
  const rgb = /^rgb\((.*)\)$/i.exec(text)?.[1] ?? text
  const parts = rgb.trim().split(/\s*,\s*|\s+/)
  if (parts.length !== 3 || parts.some((c) => !/^\d{1,3}$/.test(c) || Number(c) > 255)) return null
  return '#' + parts.map((c) => Number(c).toString(16).padStart(2, '0')).join('')
}

// A single editable field for pasted HEX or RGB values. The preview never opens a system picker.
function colorField(parent, value, action, submit) {
  const box = el('div', 'colorField'),
    preview = el('span', 'colorPreview'),
    input = el('input'),
    error = el('small', 'colorError')
  parent.append(box)
  box.append(preview, input)
  input.type = 'text'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.placeholder = 'HEX or R, G, B'
  input.maxLength = 32
  input.value = value.toUpperCase()
  input.setAttribute('aria-label', 'HEX or RGB')
  error.setAttribute('role', 'status')
  let timer
  const invalid = () => {
    input.setAttribute('aria-invalid', 'true')
    error.textContent = 'Use #FFAA00 or 255, 170, 0.'
  }
  const update = () => {
    clearTimeout(timer)
    const hex = parseColor(input.value)
    preview.style.backgroundColor = hex || 'transparent'
    input.setAttribute('aria-invalid', 'false')
    error.textContent = ''
    if (input.value && !hex) timer = setTimeout(invalid, 650)
    ok.disabled = !hex
  }
  const ok = button(box, action, null, () => {
    const hex = parseColor(input.value)
    if (!hex) return
    const problem = submit(hex)
    if (problem) {
      error.textContent = problem
      input.select()
    }
  })
  box.append(error)
  input.oninput = update
  input.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (ok.disabled) invalid()
      else ok.click()
    }
  }
  update()
  return input
}

export function paperColor(parent, label, value, apply) {
  const row = el('div', 'paperColor')
  parent.append(row)
  const sample = button(row, label + ' color', null, () => {
    sample.hidden = true
    const input = colorField(row, value, 'Apply', (c) => {
      apply(c)
    })
    const cancel = () => {
      input.parentNode.remove()
      sample.hidden = false
      sample.focus()
    }
    button(input.parentNode, 'Cancel', 'X', cancel, 15).className = 'cancelColor'
    input.onkeydown = wrapEscape(input.onkeydown, cancel)
    input.select()
  })
  sample.replaceChildren(el('span', 'colorPreview'), value.toUpperCase())
  sample.firstChild.style.background = value
}
function wrapEscape(fn, cancel) {
  return (e) => {
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      cancel()
    } else fn(e)
  }
}
function currentColor(key) {
  return key === 'pen' ? ($('inlineText')?.dataset.inkColor ?? prefs.pen) : prefs.mark
}
export function palette(p) {
  const panel = el('div', 'colorMenu'),
    options = el('div', 'swatches'),
    head = el('div', 'favHead'),
    favs = el('div', 'swatches favourites'),
    editor = el('div')
  p.append(panel)
  panel.onmousedown = (e) => {
    if ($('inlineText') && e.target.localName !== 'input') e.preventDefault()
  }
  let key = tool === 'mark' ? 'mark' : 'pen',
    editing = false
  const tabs = segments(panel, { pen: 'Ink', mark: 'Highlighter' }, key, (k) => {
    key = k
    editing = false
    render()
  })
  for (const [i, n] of ['PenTool', 'Highlighter'].entries()) tabs.children[i].prepend(icon(n, 14))
  const auto = button(panel, 'Automatic', null, () => apply('#f4eee5', true))
  panel.append(options, el('hr'), head, favs, editor)
  head.append(el('small', '', 'Favourite colors'))
  const manage = button(head, 'Edit', null, () => {
    editing = !editing
    render()
  })
  const cancel = () => {
    editor.replaceChildren()
    render()
    add.focus()
  }
  const add = button(
    head,
    'Add favourite',
    'Plus',
    () => {
      if (editor.childElementCount) return cancel()
      editing = false
      const input = colorField(editor, '', 'Add', (c) => {
        if (prefs.favourites.includes(c)) return 'Already in favourites.'
        prefs.favourites.push(c)
        apply(c)
      })
      input.onkeydown = wrapEscape(input.onkeydown, cancel)
      render()
      input.focus({ preventScroll: true })
      if (!fitPalette()) input.scrollIntoView({ block: 'nearest' })
    },
    16
  )
  function apply(c, automatic = false) {
    if (key === "pen") prefs.fixedInk = !automatic
    prefs[key] = c
    remember()
    const field = $('inlineText')
    if (field && key === 'pen') {
      field.applyInk(c)
      field.focus({ preventScroll: true })
    } else {
      field?.finishEdit()
      choose(key === 'pen' && ['text', 'ruled', 'line'].includes(tool) ? tool : key)
    }
    hide()
  }
  function draw(node, colors, remove = false) {
    node.replaceChildren()
    for (const c of colors) {
      const title = (remove ? 'Remove ' : '') + c.toUpperCase()
      const b = button(node, title, null, () => {
        if (remove) {
          prefs.favourites = prefs.favourites.filter((value) => value !== c)
          remember()
          render()
        } else apply(c)
      })
      b.dataset.tip = title
      b.style.setProperty('--c', c)
      b.replaceChildren(el('span'))
      if (remove) b.append(icon('X', 12))
      else b.setAttribute('aria-pressed', (key !== 'pen' || (prefs.fixedInk ?? (prefs.pen !== '#f4eee5'))) && currentColor(key).toLowerCase() === c)
    }
  }
  function render() {
    auto.hidden = key !== 'pen'
    auto.replaceChildren('Automatic')
    if (!(prefs.fixedInk ?? (prefs.pen !== '#f4eee5'))) auto.append(icon('Check', 14))
    draw(options, samples[key])
    if (!prefs.favourites.length) editing = false
    manage.hidden = !prefs.favourites.length
    manage.textContent = editing ? 'Done' : 'Edit'
    manage.setAttribute('aria-label', editing ? 'Done' : 'Edit favourites')
    if (editing) editor.replaceChildren()
    draw(favs, prefs.favourites, editing)
    const adding = editor.childElementCount > 0
    add.replaceChildren(icon(adding ? 'X' : 'Plus', 16))
    add.setAttribute('aria-label', adding ? 'Cancel' : 'Add favourite')
    add.dataset.tip = adding ? 'Cancel' : 'Add HEX or RGB'
  }
  render()
}
export function updateInk() {
  const c = tool === 'mark' ? prefs.mark : prefs.fixedInk ? currentColor('pen') : inkColor(currentColor('pen'))
  $('colors').style.setProperty('--tone', c)
}
