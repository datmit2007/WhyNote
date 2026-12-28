// Decide once at the beginning of a one-finger pan. Leave a 40° sector
// centered on each diagonal for free movement.
const slope = Math.tan(25 * Math.PI / 180)
export function swipeAxis(dx, dy) {
  if (Math.abs(dx) <= Math.abs(dy) * slope) return 'y'
  if (Math.abs(dy) <= Math.abs(dx) * slope) return 'x'
  return 'free'
}

// Contact dimensions are CSS points, independent of the document zoom.
// A narrow fingertip should still pan immediately after a Pencil stroke.
export function palmContact(width, height, recentPen, initial = 0) {
  const large = Math.max(width, height), small = Math.min(width, height)
  // A normal round finger can measure ~64 pt on iPad. Require stronger
  // evidence for smaller contacts, such as elongation or rapid growth.
  return large >= (recentPen ? 72 : 80) ||
    (large >= (recentPen ? 46 : 52) && small > 1 && large >= small * 1.65) ||
    (initial > 4 && large >= 56 && large >= initial * 1.8)
}

// Only the iPad editor owns finger gestures. Keep the Pencil on the regular ink path.
export function touchNavigation(canvas, view, api) {
  const fingers = new Map()
  const sheet = view.querySelector('#bounds')
  let penTime = -Infinity, palm
  let start, drag, lastTap, preview, frame, moved, tapped, history, returnScale
  const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y)
  const point = (e) => ({ x: e.clientX, y: e.clientY, time: e.timeStamp })
  const percent = (scale) => Math.round(scale / api.zoomBase() * 1000) / 10 + '%'

  function center() {
    const [a, b] = fingers.values()
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.max(1, distance(a, b)) } : a
  }

  function begin() {
    const p = center()
    const box = view.getBoundingClientRect()
    start = { ...p, cx: p.x - box.left, cy: p.y - box.top, scale: api.scale(),
      left: view.scrollLeft, top: view.scrollTop }
    history = [p]
    moved = false
  }

  // Keep the SVG and the paper on the same layer while pinching. Rasterize the
  // paths again at native resolution only when the gesture ends.
  function project(scale, p, fit = false, progress = 1) {
    const zoom = fit && progress === 1 ? 'fit' : percent(scale)
    // Use the same scale for positioning and final layout, even far down a page.
    const ratio = (zoom === 'fit' ? scale : api.zoomBase() * parseFloat(zoom) / 100) / start.scale
    const left = fit ? start.left * (1 - progress)
      : Math.max(0, (start.left + start.cx) * ratio - start.cx + start.x - p.x)
    const top = Math.max(0, (start.top + start.cy) * ratio - start.cy + start.y - p.y)
    if (!preview) {
      // Leave room for the ruling beyond the old edge when zooming out.
      sheet.style.minWidth = start.left + view.clientWidth * 4 + 'px'
      sheet.style.minHeight = start.top + view.clientHeight * 4 + 'px'
    }
    preview = { zoom, left, top }
    sheet.style.transform = 'translate3d(' + (start.left - left) + 'px,' +
      (start.top - top) + 'px,0) scale(' + ratio + ')'
  }

  function stop(commit = true) {
    cancelAnimationFrame(frame)
    frame = null
    if (!preview) return
    const target = preview
    preview = null
    sheet.style.transform = sheet.style.minWidth = sheet.style.minHeight = ''
    if (commit) api.zoom(target)
  }

  function doubleTap() {
    const fit = api.fitScale()
    const out = returnScale != null || start.scale > fit * 1.06 || start.scale >= 2.5
    const target = out ? (returnScale ?? fit) : Math.min(2.5, start.scale * 2)
    const fitPage = out && Math.abs(target - fit) < 0.001
    returnScale = out ? null : start.scale
    const since = performance.now()
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    function animate(now) {
      const t = reduced ? 1 : Math.min(1, Math.max(0, now - since) / 220)
      const progress = 1 - (1 - t) ** 3
      project(start.scale + (target - start.scale) * progress, start, fitPage, progress)
      if (t < 1) frame = requestAnimationFrame(animate)
      else stop()
    }
    frame = requestAnimationFrame(animate)
  }

  function pan(p) {
    return {
      left: start.axis === 'y' ? start.left : Math.max(0, start.left + start.x - p.x),
      top: start.axis === 'x' ? start.top : Math.max(0, start.top + start.y - p.y),
    }
  }

  function coast(p) {
    const first = history.find((q) => p.time - q.time <= 100)
    if (!first || p.time - first.time < 8 || p.time - history.at(-1).time > 70) return
    const dt = p.time - first.time
    let vx = start.axis === 'y' ? 0 : (first.x - p.x) / dt
    let vy = start.axis === 'x' ? 0 : (first.y - p.y) / dt
    const speed = Math.hypot(vx, vy)
    if (speed < 0.12) return
    const limit = Math.min(1, 3.5 / speed)
    vx *= limit
    vy *= limit
    let { left, top } = pan(p)
    let last = performance.now()
    // Integrate exponential decay in milliseconds, independent of refresh rate.
    function glide(now) {
      const elapsed = Math.max(0, now - last)
      last = now
      const decay = Math.exp(-elapsed / 285)
      left = Math.max(0, left + vx * 285 * (1 - decay))
      top = Math.max(0, top + vy * 285 * (1 - decay))
      vx = left ? vx * decay : 0
      vy = top ? vy * decay : 0
      api.panTo(left, top)
      frame = Math.hypot(vx, vy) > 0.025 ? requestAnimationFrame(glide) : null
    }
    frame = requestAnimationFrame(glide)
  }

  function render() {
    frame = null
    const p = center()
    if (p.gap) {
      project(Math.max(0.25 * api.zoomBase(), Math.min(2.5, start.scale * p.gap / start.gap)), p)
    } else {
      const { left, top } = pan(p)
      api.panTo(left, top)
    }
  }

  function reset() {
    stop(false)
    view.classList.remove('panning')
    drag?.cancel()
    drag = lastTap = returnScale = null
    fingers.clear()
  }

  function discardPalm(id) {
    const p = fingers.get(id)
    if (!p) return
    stop(false)
    drag?.cancel()
    drag = lastTap = null
    tapped = false
    view.classList.remove('panning')
    fingers.delete(id)
    if (!fingers.size && !start.gap && moved && p.time - start.time < 120)
      api.panTo(start.left, start.top)
    if (fingers.size) begin()
  }

  // UIKit can report the contact radius even when WebKit returns 1 × 1.
  window.whyNotePalm = (x, y) => {
    palm = { x, y, time: performance.now() }
    for (const [id, p] of fingers)
      if (distance(p, palm) < 30) discardPalm(id)
  }

  function handle(e) {
    if (e.pointerType !== 'touch') {
      if (e.pointerType === 'pen') penTime = performance.now()
      if (e.type === 'pointerdown') {
        stop()
        reset()
      }
      return
    }
    e.stopImmediatePropagation()
    if (e.cancelable) e.preventDefault()
    const id = e.pointerId
    const p = point(e)
    if (e.type === 'pointerdown' || e.type === 'pointermove') {
      const now = performance.now()
      const first = fingers.get(id)
      p.initial = first?.initial ?? Math.max(e.width, e.height)
      p.began = first?.began ?? p.time
      if (palmContact(e.width, e.height, now - penTime < 300, p.time - p.began < 120 ? p.initial : 0) ||
          (palm && now - palm.time < 100 && distance(p, palm) < 30)) {
        discardPalm(id)
        return
      }
    }
    if (e.type === 'pointerdown') {
      if (fingers.size >= 2 || (!drag && api.busy())) return
      if (fingers.size && distance(center(), p) < 24) return
      stop()
      fingers.set(id, p)
      canvas.setPointerCapture(id)
      tapped = fingers.size === 1
      if (tapped) {
        drag = api.select(e)
      } else {
        view.classList.remove('panning')
        drag?.cancel()
        drag = returnScale = null
      }
      if (drag || !tapped) lastTap = null
      begin()
      return
    }
    if (!fingers.has(id)) return
    const up = e.type === 'pointerup'
    if (up || e.type === 'pointermove') fingers.set(id, p)
    if (e.type === 'pointermove') {
      if (!start.gap && !moved) {
        if (distance(start, p) < (drag ? 4 : 8)) return
        if (!drag) {
          start.axis = swipeAxis(p.x - start.x, p.y - start.y)
          view.classList.add('panning')
        }
      }
      moved = true
      lastTap = null
      if (drag) return drag.move(e)
      history.push(p)
      while (history.length > 2 && p.time - history[0].time > 100) history.shift()
      if (!frame) frame = requestAnimationFrame(render)
      return
    }
    if (drag) {
      if (up) {
        if (moved || distance(start, p) >= 4) drag.move(e)
        drag.finish()
      } else drag.cancel()
      drag = null
    } else if (moved) {
      if (frame || up) {
        cancelAnimationFrame(frame)
        render()
      }
      stop()
      if (up && !start.gap) coast(p)
    } else if (up && tapped && p.time - start.time < 280 && distance(start, p) < 8) {
      if (lastTap && p.time - lastTap.time < 320 && distance(p, lastTap) < 32) {
        lastTap = null
        doubleTap()
      } else {
        lastTap = p
        api.clearSelection()
      }
    }
    view.classList.remove('panning')
    fingers.delete(id)
    if (fingers.size) begin()
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(type, handle, { capture: true, passive: false })
  document.addEventListener('pointerdown', (e) => {
    if (!fingers.size && !canvas.contains(e.target)) {
      lastTap = null
      stop()
    }
  }, true)
  window.addEventListener('blur', reset)
  document.addEventListener('visibilitychange', () => { if (document.hidden) reset() })
  return reset
}
