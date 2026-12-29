import { sharedScope } from './links.js'

export const priorities = ['conflict', 'syncing', 'pending', 'done', 'online', 'paused', 'retrying', 'offline', 'disconnected']

export const labels = {
  idle: 'Not paired', pairing: 'Waiting for device', online: 'Connected', offline: 'Offline',
  retrying: 'Reconnecting…', disconnected: 'Disconnected', syncing: 'Syncing…', done: 'Synced',
  paused: 'Paused', pending: 'Pending', conflict: 'Needs attention',
}
export const symbols = {
  idle: 'Wifi', pairing: 'Qr', online: 'Wifi', offline: 'Offline', retrying: 'Refresh',
  disconnected: 'Offline', syncing: 'Refresh', done: 'Check', paused: 'Pause',
  pending: 'Clock', conflict: 'Alert',
}

export function activeScope(link, s) {
  if (!link) return null
  const cfg = s.files.settings()
  const local = sharedScope(cfg, link.path)
  if (local?.kind === 'notebook' || (cfg.incomingNotebook && cfg.returnNew !== false && link.keep))
    return { kind: 'notebook' }
  if (link.remoteScope?.kind === 'notebook') return link.remoteScope
  return local || link.remoteScope || { kind: 'page' }
}
export function scopeName(scope) {
  if (!scope) return 'Not shared'
  if (scope.kind === 'notebook') return 'Entire notebook'
  if (scope.kind === 'folder') return scope.root ? 'Folder · ' + scope.root : 'Folder'
  return 'This page'
}
export function status(l, s) {
  const { state, paused } = s
  if (l?.problem || l?.remoteIssue) return 'conflict'
  if (s.files.settings().paused) return 'paused'
  if (state.phase !== 'online') return state.phase
  if (paused()) return 'paused'
  if (!l) return 'online'
  if (state.busy.has(l.id)) return 'syncing'
  return l.tag === l.synced ? 'done' : 'pending'
}

export function deviceStatus(s) {
  const cfg = s.files.settings()
  if (s.state.issues.size || cfg.links.some(l => l.problem || l.remoteIssue)) return 'conflict'
  return status(null, s)
}

export function presence(s, path) {
  const l = s.files.byPath(path)
  const key = status(l, s)
  const kind = activeScope(l, s)?.kind
  const scope = kind ? { notebook: 'Notebook', folder: 'Folder', page: 'Page' }[kind] : 'Not shared'
  return { key, hint: scope + ' · ' + labels[key] }
}
