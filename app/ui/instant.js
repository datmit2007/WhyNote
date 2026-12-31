// A preview is disposable. Only the normal notebook operations can save ink.
// Each peer has one pending frame, so a slow connection skips stale frames.
export function instantInk({ client, current, exchange, render, compact, hover }) {
  let latest, revision = 0, waiting, sending = false, reading = false
  let sent, received
  let active, cursor, heartbeat, held, retryAt = 0
  function refresh() {
    const link = current()
    if (held?.type === 'hover' && !hover()) lift()
    if (active !== link || active?.key !== cursor?.key) {
      sent = received = null
      active = link
      cursor = link && { key: link.key }
      lift()
      latest = null
      waiting?.()
      render(null)
    }
    if (client && active && !reading && Date.now() >= retryAt) pull()
  }
  function lift() {
    clearTimeout(heartbeat)
    held = null
    // Desktop edits must survive a pen lift until the next tablet pull.
    if (!client && latest) {
      const final = latest
      setTimeout(() => { if (latest === final) latest = null }, 650)
    }
  }
  function keepAlive() {
    if (!held || current() !== active) return lift()
    queue(held)
    heartbeat = setTimeout(keepAlive, 950)
  }
  function publish({ detail }) {
    const link = current()
    if (!link || link.id !== detail.page) return
    refresh()
    if (detail.type === 'hover') {
      if (!hover() || (held && held.type !== 'hover')) return
      if (!detail.visible) {
        if (held) { lift(); queue(detail) }
        return
      }
    }
    if (detail.type === 'edit' && (!compact() || detail.show.length + detail.hide.length > 2048 ||
        detail.show.reduce((n, item) => n + item.d.length, 0) > 1048576)) return
    if (!held) heartbeat = setTimeout(keepAlive, 950)
    held = detail
    queue(detail)
  }
  function queue(detail) {
    latest = { ...detail, key: active.key, revision: ++revision }
    waiting?.()
    if (client && !sending) push()
  }
  async function push() {
    sending = true
    try {
      while (latest && current() === active) {
        const frame = latest
        latest = null
        // Only replace the changing tail of a long SVG path. The prefix
        // must come from the last acknowledged frame of the same stroke.
        let payload = frame
        if (compact() && frame.d?.length > 512 && sent?.id === frame.id && sent.d) {
          let n = 0
          const end = Math.min(sent.d.length, frame.d.length)
          while (n < end && sent.d.charCodeAt(n) === frame.d.charCodeAt(n)) n++
          if (n > 256) payload = { ...frame, base: sent.revision, prefix: n, d: frame.d.slice(n) }
        }
        let reply = await exchange('push', payload)
        if (reply?.reset && current() === active) reply = await exchange('push', frame)
        sent = reply?.ink ? frame : null
      }
    } catch {
      sent = null
      // A dropped preview never blocks the committed stroke.
    } finally { sending = false }
  }
  async function pull() {
    reading = true
    try {
      while (active && current() === active) {
        const request = cursor
        const reply = await exchange('pull', { page: active.id, ...request })
        if (cursor !== request || current() !== active) break
        if (!reply?.ink) throw Error('Preview unavailable')
        if (reply.frame) {
          request.revision = reply.frame.revision
          receive(reply.frame)
        }
      }
    } catch {
      retryAt = Date.now() + 1000
    } finally { reading = false }
  }
  function matches(frame) {
    const link = current()
    return link && frame.page === link.id && frame.key === link.key
  }
  function receive(frame) {
    if (matches(frame) && (frame.type !== 'hover' || hover())) render(frame)
  }
  async function answer(request) {
    if (client || !matches(request)) return { retry: true }
    if (request.lane === 'push') {
      if (request.prefix !== undefined) {
        if (!received || request.base !== received.revision || request.id !== received.id ||
            !Number.isInteger(request.prefix) || request.prefix < 0 || request.prefix > received.d.length ||
            typeof request.d !== 'string' || request.prefix + request.d.length > 1048576) return { ink: true, reset: true }
        request.d = received.d.slice(0, request.prefix) + request.d
      }
      received = typeof request.d === 'string' ? request : null
      receive(request)
      return { ink: true }
    }
    if (request.lane !== 'pull' || waiting) return { retry: true }
    // Wake a waiting tablet as soon as the desktop pen moves.
    if (!latest || latest.revision === request.revision) {
      await new Promise(resolve => {
        const timer = setTimeout(() => waiting?.(), 850)
        waiting = () => {
          clearTimeout(timer)
          waiting = null
          resolve()
        }
      })
    }
    if (!matches(request)) return { retry: true }
    return { ink: true, frame: latest?.revision !== request.revision ? latest : null }
  }
  window.addEventListener('inkLift', lift)
  window.addEventListener('inkPreview', publish)
  window.addEventListener('wifiState', refresh)
  document.addEventListener('visibilitychange', refresh)
  return { answer, refresh }
}
