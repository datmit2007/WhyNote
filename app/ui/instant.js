// A preview is disposable. Only the normal notebook operations can save ink.
// Each peer has one pending frame, so a slow connection skips stale frames.
export function instantInk({ client, current, exchange, render }) {
  let latest, revision = 0, waiting, sending = false, reading = false
  let active, cursor, heartbeat, held, retryAt = 0
  function refresh() {
    const link = current()
    if (active !== link || active?.key !== cursor?.key) {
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
    if (!client) latest = null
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
        await exchange('push', frame)
      }
    } catch {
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
    if (matches(frame)) render(frame)
  }
  async function answer(request) {
    if (client || !matches(request)) return { retry: true }
    if (request.lane === 'push') {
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
