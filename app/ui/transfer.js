// Keep native frames below 16 MiB. Only page payloads can span frames.
// Each authenticated session owns one short-lived staging area. The usual
// offer/put revision and identity checks run only after the last piece.
const limit = 16 * 1024 * 1024
const chunk = 4 * 1024 * 1024
const max = 168 * 1024 * 1024 // 100 MiB of media as base64 + 32 MiB of page JSON
export const tooLarge = 'Saved locally · Too large to sync. Update both apps or reduce the images.'
export function fits(text) {
  return text.length < limit / 3 || (text.length <= limit && new TextEncoder().encode(text).length <= limit)
}
function valid(size) {
  return Number.isSafeInteger(size) && size > 0 && size <= max
}

export async function sendPage(text, request, current) {
  if (!valid(text.length)) throw Error(tooLarge)
  const transfer = crypto.randomUUID()
  for (let offset = 0; offset < text.length; offset += chunk) {
    if (!current()) return null
    const reply = await request('piece', { transfer, offset, total: text.length, part: text.slice(offset, offset + chunk) })
    if (reply.next !== Math.min(offset + chunk, text.length)) return null
  }
  if (!current()) return null
  return request('complete', { transfer })
}

export async function fetchPage(info, request, current) {
  if (!valid(info.total)) throw Error(tooLarge)
  const parts = []
  for (let offset = 0; offset < info.total; offset += chunk) {
    if (!current()) return null
    const piece = await request('readPiece', { transfer: info.transfer, offset })
    if (piece.offset !== offset || typeof piece.part !== 'string' ||
        piece.part.length !== Math.min(chunk, info.total - offset)) return null
    parts.push(piece.part)
  }
  return JSON.parse(parts.join(''))
}

export function transferBuffer() {
  let entry, timer
  function clear() {
    clearTimeout(timer)
    entry = null
  }
  function retain(value) {
    clear()
    entry = value
    timer = setTimeout(clear, 45000)
    timer?.unref?.()
  }
  function offer(text, page, key, tag) {
    if (!valid(text.length)) return { error: tooLarge }
    const transfer = crypto.randomUUID()
    retain({ transfer, page, key, tag, text })
    return { transfer, total: text.length }
  }
  function take(m, linked) {
    const { transfer, total, offset, part } = m
    if (typeof transfer !== 'string' || transfer.length !== 36) return
    if (m.op === 'piece' && offset === 0 && valid(total))
      retain({ transfer, total, parts: [], next: 0 })
    if (!entry || entry.transfer !== transfer) return
    const data = entry
    if (m.op === 'readPiece' && data.text) {
      const link = linked(data.page)
      if (!link || link.key !== data.key || link.tag !== data.tag ||
          !Number.isSafeInteger(offset) || offset < 0 || offset >= data.text.length) { clear(); return }
      const result = { offset, part: data.text.slice(offset, offset + chunk) }
      if (offset + chunk >= data.text.length) clear()
      else retain(data)
      return result
    }
    if (!data.parts) return
    if (m.op === 'piece' && total === data.total && offset === data.next &&
        typeof part === 'string' && part.length === Math.min(chunk, total - offset)) {
      data.parts.push(part)
      data.next += part.length
      retain(data)
      return { next: data.next }
    }
    clear()
    if (m.op === 'complete' && data.next === data.total) return JSON.parse(data.parts.join(''))
  }
  return { clear, offer, take }
}
