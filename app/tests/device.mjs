// Isolated editor instances with a disposable in-memory notebook and native
// bridge. Exercise production peer, store, link and merge code without a UI.
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function device(ipad = false, mac = false, restart = null) {
  const dir = mkdtempSync(join(tmpdir(), 'whynote-peers-'))
  const name = crypto.randomUUID()
  const pages = new Map(), folders = new Set(), history = new Map()
  const requests = new Map()
  const window = new EventTarget()
  window.chrome = { webview: new EventTarget() }
  const env = globalThis[name] = {
    ipad, mac, targets: [], timers: [], window, document: new EventTarget(), pages, folders, history,
    time: Date.now(), alerts: [], target: null,
    setInterval(fn) { env.timers.push(fn); env.tick ||= fn },
    setTimeout() {},
    async request(text, slot = 0) {
      const request = crypto.randomUUID()
      return new Promise(resolve => {
        requests.set(request, resolve)
        window.chrome.webview.dispatchEvent(new MessageEvent('message', { data: { event: 'lan', request, text, slot } }))
      })
    },
    async host(op, args = {}) {
      const p = args.path
      switch (op) {
        case 'lanName': return ipad ? 'Tablet' : 'Desktop'
        case 'lanStart': return 'test'
        case 'lanExchange': return (env.targets[args.slot] || env.target).request(args.text, 0, args.computer, args.service)
        case 'lanReply': requests.get(args.request)(args.text); requests.delete(args.request); return
        case 'lanRemember': return 'test'
        case 'lanCheckpoint':
          if (args.text) history.set(args.page, args.text)
          return history.get(args.page) || ''
        case 'list': return { pages: [...pages.keys()], folders: [...folders] }
        case 'trash':
          if (args.expectedID && args.expectedID !== pages.get(p)?.doc.id) throw Error('Different page.')
          pages.delete(p)
          return
        case 'prefs': return
        case 'folder': folders.add(p); return
        case 'move':
          if (!args.folder) { pages.set(args.to, pages.get(p)); pages.delete(p); return }
          if (!folders.has(p) || folders.has(args.to)) throw Error('Invalid folder move')
          for (const dir of [...folders]) if (dir === p || dir.startsWith(p + '/')) {
            folders.delete(dir)
            folders.add(args.to + dir.slice(p.length))
          }
          for (const path of [...pages.keys()]) if (path.startsWith(p + '/')) {
            pages.set(args.to + path.slice(p.length), pages.get(path))
            pages.delete(path)
          }
          return
        case 'new':
        case 'save': {
          if (pages.has(p) !== (op === 'save')) throw Error('Invalid write')
          const assets = { ...args.assets }
          for (const key in assets) assets[key] ??= pages.get(p).assets[key]
          pages.set(p, structuredClone({ doc: args.doc, assets }))
          return
        }
        case 'read': return structuredClone(pages.get(p))
        case 'lanForget': case 'lanCancel': case 'lanStop': return
        default: throw Error(op)
      }
    },
    close() { rmSync(dir, { recursive: true, force: true }); delete globalThis[name] },
  }
  const preamble = "const env=globalThis['" + name + "'],{window,document,setInterval,setTimeout}=env,Date={now:()=>env.time}\n"
  for (const file of ['sync', 'causal', 'remoteUndo', 'identity', 'links', 'exchange', 'transfer', 'instant', 'peer', 'syncFiles', 'store']) {
    const code = readFileSync(new URL('../ui/' + file + '.js', import.meta.url), 'utf8')
    writeFileSync(join(dir, file + '.js'), (['peer','instant'].includes(file) ? preamble : preamble.replace(',Date={now:()=>env.time}', '')) + code)
  }
  writeFileSync(join(dir, 'ui.js'), preamble + `
    export const host=env.host,isIPad=env.ipad,isMac=env.mac,toast=text=>env.alerts.push(text)
    const state={dataset:{},classList:{contains:()=>false,toggle(){}}}
    export const $=id=>id==='saveState'?state:null
  `)
  writeFileSync(join(dir, 'drawing.js'), preamble + 'export const busy=()=>env.busy,redrawRemote=()=>{}')
  for (const file of ['peer','syncFiles','store']) env[file] = await import(pathToFileURL(join(dir,file+'.js')))
  if (restart) {
    for (const [path, page] of restart.pages) pages.set(path, structuredClone(page))
    for (const dir of restart.folders) folders.add(dir)
    for (const [key, value] of restart.history) history.set(key, value)
    Object.assign(env.store.prefs, structuredClone(restart.store.prefs))
    await env.store.scan()
  }
  env.peer.setup({ refresh() {}, blocked: () => false })
  env.sync = async (slot = 0) => { env.time += 1600; await env.timers[slot]() }
  return env
}
