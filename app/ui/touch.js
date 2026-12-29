// Decide once at the beginning of a one-finger pan. Leave a 40° sector
// centered on each diagonal for free movement.
const slope = Math.tan(25 * Math.PI / 180)
export function swipeAxis(dx, dy) {
  if (Math.abs(dx) <= Math.abs(dy) * slope) return 'y'
  if (Math.abs(dy) <= Math.abs(dx) * slope) return 'x'
  return 'free'
}

// A stationary contact spreading across the glass can be a resting palm.
// Never reject a finger just because its reported radius is large.
export function palmContact(width, height, recentPen, initial = 0) {
  const span = Math.max(width, height)
  return initial > 4 && span >= (recentPen ? 96 : 112) && span >= initial * 2
}

// Carry only the component along the new flick. Never pull an axis-locked
// swipe sideways or make the next flick fight outgoing momentum.
export function flickVelocity(x, y, prior, duration) {
  const speed = Math.hypot(x, y)
  if (speed < 0.12) return { x: 0, y: 0 }
  let extra = 0
  if (prior && duration < 290 && speed >= 0.35) {
    const along = (prior.x * x + prior.y * y) / speed
    if (along > 0.85 * Math.hypot(prior.x, prior.y))
      extra = Math.min(1.75 * speed, along * Math.exp(-duration / 420))
  }
  const gain = Math.min(6.8, Math.min(speed, 3.5) + extra) / speed
  return { x: x * gain, y: y * gain }
}

// Only the iPad editor owns finger gestures. Keep the Pencil on the regular ink path.
export function touchNavigation(canvas, view, api) {
  const fingers = new Map()
  const sheet = view.querySelector('#bounds')
  let momentum
  let penTime = -Infinity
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
    frame = momentum = null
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
    const initial = flickVelocity(vx, vy, start.carry, p.time - start.time)
    if (!initial.x && !initial.y) return
    vx = initial.x
    vy = initial.y
    const tau = 360
    let { left, top } = pan(p)
    let last = performance.now()
    momentum = { ...initial, time: last }
    // Integrate exponential decay in milliseconds, independent of refresh rate.
    function glide(now) {
      const elapsed = Math.max(0, now - last)
      last = now
      const decay = Math.exp(-elapsed / tau)
      left = Math.max(0, left + vx * tau * (1 - decay))
      top = Math.max(0, top + vy * tau * (1 - decay))
      vx = left ? vx * decay : 0
      vy = top ? vy * decay : 0
      api.panTo(left, top)
      momentum = Math.hypot(vx, vy) > 0.025 ? { x: vx, y: vy, time: now } : null
      frame = momentum ? requestAnimationFrame(glide) : null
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

  function handle(e) {
    if (e.pointerType !== 'touch') {
      if (e.pointerType === 'pen' && e.type !== 'pointermove') penTime = performance.now()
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
    if (e.type === 'pointerdown' && fingers.has(id)) reset()
    if (e.type === 'pointermove' && fingers.size === 1 && fingers.has(id) && !moved && tapped &&
        p.time - start.time < 150 && distance(start, p) < 12 &&
        palmContact(e.width, e.height, performance.now() - penTime < 300, start.span)) {
      reset()
      return
    }
    if (e.type === 'pointerdown') {
      if (fingers.size >= 2 || (!drag && api.busy())) return
      const carry = momentum && performance.now() - momentum.time < 90 ? momentum : null
      p.span = Math.max(e.width, e.height)
      stop()
      canvas.setPointerCapture(id)
      fingers.set(id, p)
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
      if (tapped && !drag) start.carry = carry
      return
    }
    if (!fingers.has(id)) return
    const up = e.type === 'pointerup'
    if (up || e.type === 'pointermove') fingers.set(id, p)
    if (e.type === 'pointermove') {
      if (!start.gap && !moved) {
        // Wait for deliberate travel before moving the page. Quick swipes
        // still start immediately. Never revoke a committed gesture.
        const threshold = drag ? 4 : p.time - start.time < 90 ? 12 : 8
        if (distance(start, p) < threshold) return
        if (!drag) {
          start.axis = swipeAxis(p.x - start.x, p.y - start.y)
          view.classList.add('panning')
        }
      }
      moved = true
      lastTap = null
      if (drag) return drag.move(e)
      const last = history.at(-1)
      if (start.carry && (last.x - p.x) * start.carry.x + (last.y - p.y) * start.carry.y < 0)
        start.carry = null
      // Estimate release speed from the new direction after a reversal,
      // even when an earlier sample in the 100 ms window was much faster.
      const origin = history[0], dx = p.x - last.x, dy = p.y - last.y
      if (Math.hypot(dx, dy) >= 2 && (last.x - origin.x) * dx + (last.y - origin.y) * dy < 0)
        history = [last]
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
