import { $, button, choice, host, toast, isMac, isIPad } from './ui.js'
import { library } from './store.js'

export function versionLabel() {
  const platform = isIPad ? 'iPad' : isMac ? 'Mac' : 'Windows'
  const installed = library.build ? library.version + ' (' + library.build + ')' : '1.4.3 (25)'
  return 'WhyNote ' + installed + ' · ' + platform
}

let active = false, started = false, canRestart, lastInput = 0
let status = 'Updates install automatically at startup.', needsAccess = false, paint
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
function display(value) {
  status = value
  paint?.()
}
export function autoCheck(ready) {
  if (started || isIPad) return
  started = true
  canRestart = ready
  const touch = () => { lastInput = performance.now() }
  for (const type of ['pointerdown','keydown','wheel','notebookEdit'])
    window.addEventListener(type, touch, { capture: true, passive: true })
  // The first page and its native bridge are already ready. Never block opening offline.
  run()
}
async function run(connect = false) {
  if (active || !canRestart) return
  active = true
  let phase = 'check'
  display('Looking for a newer build…')
  try {
    const next = await host(connect ? 'updateConnect' : 'updateCheck')
    needsAccess = !next?.connected
    if (needsAccess) return display('The update repository is unavailable. If it is private, connect GitHub.')
    if (!next.available) return display('Up to date. Updates install automatically at startup.')
    phase = 'download'
    const label = next.version + ' (' + next.build + ')'
    display('Downloading and verifying ' + label + '…')
    await host('updateDownload')
    // Wait for a safe boundary. Never close a dialog, an unfinished stroke or a text draft.
    phase = 'install'
    display('Ready to install ' + label + '. WhyNote will restart when idle.')
    toast('WhyNote ' + label + ' will restart when idle.')
    await wait(1700)
    while (document.hidden || document.body.inert || $('dialog').open || !$('popup').hidden ||
           !canRestart() || (lastInput && performance.now() - lastInput < 10000)) await wait(500)
    document.body.inert = true
    await window.whyNoteSave()
    await host('updateInstall')
  } catch (e) {
    if (phase === 'install') document.body.inert = false
    if (phase === 'check') {
      needsAccess = true
      display('Updates unavailable. Check your connection or repository access.')
    } else {
      display('Update stopped. ' + e.message)
      toast(status)
    }
  } finally { active = false; paint?.() }
}

export function updatePanel(area) {
  const label = choice(area, versionLabel(), status).querySelector('small')
  const account = choice(area, 'Private repository', 'Use a read-only GitHub token for this repository only.')
  const connect = button(account, 'Connect GitHub', null, () => run(true))
  paint = () => {
    label.textContent = status
    account.hidden = !needsAccess
    connect.disabled = active
  }
  paint()
}
