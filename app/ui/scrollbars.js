// The drawn workspace can grow indefinitely. The thumb tracks the used part of it,
// with extra room only while the user is exploring beyond the last object.
export function scrollbars(view, pan, overlay = false) {
  let fade
  function show() {
    if (!overlay) return
    clearTimeout(fade)
    view.classList.add('scrolling')
    fade = setTimeout(() => view.classList.remove('scrolling'), 420)
  }
  function axis(id, vertical) {
    const track = document.getElementById(id),
      thumb = track.firstElementChild
    const size = vertical ? 'clientHeight' : 'clientWidth'
    const at = vertical ? 'scrollTop' : 'scrollLeft'
    const coordinate = vertical ? 'clientY' : 'clientX'
    const pos = vertical ? 'top' : 'left'
    const length = vertical ? 'height' : 'width'
    let end = 0,
      extra = 0,
      range = 0,
      travel = 0,
      drag = null,
      raf
    const scroll = (n) =>
      vertical ? pan(view.scrollLeft, Math.max(0, n)) : pan(Math.max(0, n), view.scrollTop)
    function refresh() {
      const page = view[size],
        offset = view[at],
        normal = Math.max(0, Math.ceil(end - page))
      if (!drag && offset <= Math.floor(normal * 0.8)) extra = 0
      range = Math.max(normal, extra)
      if (offset > 0 && offset >= range - 1) {
        extra = range = offset + Math.max(180, Math.round(page * 0.8))
      }
      track.hidden = !page || range <= 0
      if (track.hidden) return
      const rail = track[size] - 4
      const span = Math.min(rail - 6, Math.max(36, Math.round((rail * page) / (range + page))))
      travel = rail - span
      thumb.style[length] = span + 'px'
      thumb.style[pos] = 2 + Math.round((offset * travel) / range) + 'px'
      track.setAttribute('aria-valuemax', range)
      track.setAttribute('aria-valuenow', offset)
    }
    function slide(e) {
      if (!drag || e.pointerId !== drag.id) return
      const delta = e[coordinate] - drag.start
      const target = drag.offset + delta * drag.ratio
      drag.hold = target >= drag.max - 0.5 && delta > 0
      scroll(Math.min(drag.max, target))
      refresh()
      if (drag.hold && !raf) {
        drag.since = performance.now()
        raf = requestAnimationFrame(continueScroll)
      }
    }
    function continueScroll(t) {
      raf = null
      if (!drag?.hold) return
      if (t - drag.since > 230) {
        const step = Math.max(1, (view[size] * Math.min(40, t - drag.last)) / 1050)
        scroll(view[at] + step)
        refresh()
        drag.offset += step
        drag.max += step
      }
      drag.last = t
      raf = requestAnimationFrame(continueScroll)
    }
    track.onpointerdown = (e) => {
      if (e.button !== 0 || !range || drag) return
      e.preventDefault()
      show()
      if (e.target !== thumb) {
        const side = e[coordinate] < thumb.getBoundingClientRect()[pos] ? -1 : 1
        scroll(Math.min(range, view[at] + side * view[size] * 0.88))
        refresh()
        return
      }
      track.setPointerCapture(e.pointerId)
      track.classList.add('dragging')
      drag = {
        id: e.pointerId,
        start: e[coordinate],
        offset: view[at],
        max: range,
        ratio: range / travel,
        last: performance.now(),
      }
    }
    track.onpointermove = slide
    track.onlostpointercapture =
      track.onpointercancel =
      track.onpointerup =
        (e) => {
          if (!drag || e.pointerId !== drag.id) return
          drag = null
          track.classList.remove('dragging')
          show()
          cancelAnimationFrame(raf)
          raf = null
          refresh()
        }
    track.onwheel = (e) => {
      e.preventDefault()
      const factor = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? view[size] : 1
      scroll(view[at] + (vertical ? e.deltaY : e.deltaX || e.deltaY) * factor)
    }
    track.onkeydown = (e) => {
      const delta = {
        ArrowDown: 48,
        ArrowUp: -48,
        ArrowRight: 48,
        ArrowLeft: -48,
        PageUp: -view[size] * 0.9,
        PageDown: view[size] * 0.9,
        Home: -view[at],
        End: range - view[at],
      }[e.key]
      if (delta === undefined) return
      e.preventDefault()
      scroll(view[at] + delta)
    }
    return {
      refresh,
      set(n, reset) {
        if (end !== n || reset) extra = 0
        end = n
        refresh()
      },
    }
  }
  const x = axis('horizontal', false),
    y = axis('vertical', true)
  function refresh() {
    x.refresh()
    y.refresh()
  }
  const resize = new ResizeObserver(refresh)
  for (const id of ['horizontal', 'vertical']) resize.observe(document.getElementById(id))
  view.addEventListener('scroll', () => {
    refresh()
    show()
  })
  return (w, h, reset = false) => {
    x.set(w, reset)
    y.set(h, reset)
  }
}
