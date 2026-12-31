// Keep the stream independent of the short lightning burst. Move in CSS
// pixels, so changing the fill width never moves a particle off its path.
export function particles(flow) {
  const canvas = document.createElement('canvas')
  canvas.className = 'speedParticles'
  flow.append(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const spacing = [0, 31, 54, 86]
  let frame, last, distance = 0, width
  function draw(now) {
    if (!canvas.isConnected) return
    const fast = flow.closest('.speedPanel').dataset.mode === 'instant'
    const elapsed = Math.min(64, now - (last ?? now))
    last = now
    distance = (distance + elapsed * (fast ? .218 : .065)) % 112
    ctx.clearRect(0, 0, width, 9)
    const length = fast ? 14 : 9
    for (let base = -distance; base < width; base += 112) {
      for (let i = 0; i < spacing.length; i++) {
        const x = base + spacing[i], y = i % 2 ? 5.8 : 3.2
        if (x < -length || x > width) continue
        const tail = ctx.createLinearGradient(x, y, x + length, y)
        tail.addColorStop(0, '#fffc')
        tail.addColorStop(1, '#ffffff00')
        ctx.fillStyle = tail
        ctx.fillRect(x, y - 1, length, 2)
        ctx.fillStyle = 'white'
        ctx.beginPath()
        ctx.arc(x, y, 1.45, 0, 2 * Math.PI)
        ctx.fill()
      }
    }
    frame = requestAnimationFrame(draw)
  }
  // Hidden dialogs, Standard and Reduce Motion have a zero-sized stream.
  new ResizeObserver(([entry]) => {
    cancelAnimationFrame(frame)
    width = entry.contentRect.width
    if (!width || !entry.contentRect.height) {
      last = undefined
      return
    }
    const scale = Math.min(2, devicePixelRatio)
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(9 * scale)
    ctx.scale(scale, scale)
    draw(performance.now())
  }).observe(canvas)
}

// Keep the native range for the keyboard and assistive technology. A drag
// previews intermediate positions but only sends one change on release.
export function dragSpeed(rail, slider, thumb, preview, commit, restore) {
  let drag
  function move(e) {
    if (drag?.id !== e.pointerId) return
    const pos = Math.min(drag.width, Math.max(0, e.clientX - drag.origin))
    const index = Math.round(Number(slider.max) * pos / drag.width)
    const stop = index * drag.width / Number(slider.max)
    // Ease into the nearest detent over the last 18 px, with no hard jump.
    const t = Math.min(1, Math.abs(pos - stop) / 18)
    const snapped = stop + (pos - stop) * t * (2 - t)
    drag.index = index
    preview(index, snapped / drag.width)
  }
  rail.onpointerdown = e => {
    if (drag || !e.isPrimary || e.button !== 0) return
    e.preventDefault()
    slider.focus({ preventScroll: true })
    const { left, width } = rail.getBoundingClientRect()
    const knob = thumb.getBoundingClientRect()
    const offset = e.clientX - knob.left - knob.width / 2
    drag = { id: e.pointerId, width, origin: left + (Math.abs(offset) <= 12 ? offset : 0) }
    rail.setPointerCapture(e.pointerId)
    rail.classList.add('dragging')
    move(e)
  }
  rail.onpointermove = move
  rail.onpointerup = e => {
    if (drag?.id !== e.pointerId) return
    move(e)
    const { index } = drag
    drag = null
    rail.classList.remove('dragging')
    commit(index)
  }
  rail.onpointercancel = rail.onlostpointercapture = e => {
    if (drag?.id !== e.pointerId) return
    drag = null
    rail.classList.remove('dragging')
    restore()
  }
}
