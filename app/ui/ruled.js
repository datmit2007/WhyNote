// The original text keeps explicit newlines. Soft wraps only affect rendering.
export const firstRule = 21
export function ruling(paper) {
  const step = paper.gap / (paper.pattern === 'grid' || paper.pattern === 'dots' ? 2 : 1)
  return { step, start: paper.pattern === 'dots' ? step / 2 : firstRule }
}
export function visualLines(o) {
  if (!o.ruled || !o.wraps?.length) return o.text.split('\n')
  const lines = []
  let from = 0
  for (const i of [...o.wraps, o.text.length]) {
    lines.push(...o.text.slice(from, i).split('\n'))
    from = i
  }
  return lines
}
export function align(o, paper) {
  const { step, start } = ruling(paper)
  const base = start + Math.max(0, Math.round((o.y + o.baseline - o.start) / o.step)) * step
  const baseline = Math.min(base, o.size)
  return {
    ...o,
    start,
    step,
    baseline,
    y: base - baseline,
    h: baseline + (visualLines(o).length - 1) * step + o.size * 0.3,
  }
}

// Measure the same font and wrapping as the native multiline editor, including IME input.
export function lineMetrics(input) {
  const mirror = document.createElement('div'),
    marker = document.createElement('span')
  mirror.className = 'lineMeasure'
  marker.style.display = 'inline-block'
  mirror.append(marker)
  document.body.append(mirror)
  function configure(width, size, step) {
    for (const node of [input, mirror]) {
      node.style.width = width + 'px'
      node.style.fontSize = size + 'px'
      node.style.lineHeight = step + 'px'
    }
    return marker.offsetTop
  }
  function measure(text, step) {
    const wraps = []
    let offset = 0,
      w = 0
    const range = document.createRange()
    for (const line of text.split('\n')) {
      if (line.length) {
        const node = document.createTextNode(line)
        mirror.replaceChildren(node)
        range.selectNodeContents(node)
        for (const rect of range.getClientRects()) w = Math.max(w, rect.width)
        const top = (i) => {
          range.setStart(node, i)
          range.setEnd(node, i + 1)
          return range.getBoundingClientRect().top
        }
        let start = 0
        while (start < line.length) {
          const y = top(start)
          if (top(line.length - 1) < y + step * 0.6) break
          let lo = start + 1,
            hi = line.length - 1
          while (lo < hi) {
            const mid = (lo + hi) >> 1
            if (top(mid) < y + step * 0.6) lo = mid + 1
            else hi = mid
          }
          wraps.push(offset + lo)
          start = lo
        }
      }
      offset += line.length + 1
    }
    return { wraps, w }
  }
  function caret(value, index) {
    const step = parseFloat(input.style.lineHeight)
    const node = document.createTextNode(value + '\u200b')
    mirror.replaceChildren(node, marker)
    const range = document.createRange()
    range.setStart(node, index)
    range.setEnd(node, index + 1)
    const rect = range.getBoundingClientRect(),
      box = mirror.getBoundingClientRect()
    const row = Math.max(0, Math.floor((rect.top + rect.height / 2 - box.top) / step))
    mirror.replaceChildren(marker)
    return { row, col: rect.left - box.left }
  }
  return { configure, measure, caret, remove: () => mirror.remove() }
}
