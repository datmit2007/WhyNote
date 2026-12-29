import { $, el, button, choice, toggle, host, toast, isMac } from './ui.js'
import { prefs, remember } from './store.js'

let latest, checking, installing = false, message
const channel = 'WhyNote 1.3 · ' + (isMac ? 'Mac' : 'Windows')
function check(connect = false) {
  if (checking) return checking
  checking = host(connect ? 'updateConnect' : 'updateCheck').then(value => {
    if (value) latest = value
    message = null
  }).catch(() => {
    message = 'Could not check GitHub. Check your connection and repository access.'
  }).finally(() => { checking = null })
  return checking
}
export function autoCheck(open) {
  async function poll() {
    if (prefs.checkUpdates === false || installing || document.hidden) return
    await check()
    if (latest?.available && !message && !$('dialog').open)
      toast('WhyNote ' + latest.version + ' is available', 'Review', open)
  }
  setTimeout(poll, 2400)
  setInterval(poll, 6 * 3600000)
}
export function updatePanel(area) {
  const row = choice(area, channel, 'Checking for updates…')
  const label = row.querySelector('small')
  const primary = button(row, 'Check now', null, () => run(false))
  toggle(choice(area, 'Check automatically', 'Check at startup and every six hours. You choose when to install.'),
    prefs.checkUpdates !== false, on => { prefs.checkUpdates = on; remember() })
  const account = choice(area, 'Private repository', 'Read-only access to datmit2007/WhyNote.')
  const connect = button(account, 'Connect GitHub', null, () => run(true))
  const note = el('small', 'caption')
  area.append(note)
  function paint() {
    const available = latest?.available && !message
    const busy = installing || !!checking
    const paired = latest?.connected
    label.textContent = installing ? 'Downloading and verifying…' : checking ? 'Checking for updates…' :
      message || (!latest ? 'Automatic checks are off.' : !paired ? 'Connect GitHub to check for updates.' :
      available ? 'Version ' + latest.version + ' is available.' : 'You’re up to date.')
    primary.textContent = available ? 'Update now' : 'Check now'
    connect.textContent = paired ? 'Change access' : 'Connect GitHub'
    for (const b of [connect, primary]) {
      b.setAttribute('aria-label', b.textContent)
      b.disabled = busy
    }
    primary.hidden = !busy && latest?.connected === false && !message
    note.textContent = available ? 'WhyNote will save your pages and restart after checking the download.' :
      paired ? '' : 'Use a fine-grained GitHub token for WhyNote only, with Contents set to Read-only.'
  }
  async function run(link) {
    if (installing || checking) return
    if (link || !latest?.available || message) {
      const task = check(link)
      paint()
      await task
    } else {
      installing = true
      paint()
      try {
        await host('updateDownload')
        const dialog = $('dialog')
        if (dialog.open && dialog.getAttribute('aria-label') !== 'Settings')
          throw Error('Finish the current task, then try again.')
        dialog.close()
        document.body.inert = true
        await window.whyNoteSave()
        await host('updateInstall')
        return
      } catch (e) {
        document.body.inert = false
        message = 'Update stopped. ' + e.message
        toast(message)
      } finally { installing = false }
    }
    paint()
  }
  if (checking || (!latest && prefs.checkUpdates !== false)) check().then(paint)
  paint()
}
