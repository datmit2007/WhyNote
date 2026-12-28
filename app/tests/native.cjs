// Exercise the actual WinForms and WebView2 code without a visible window or shared profile.
const path = require('node:path'),
  fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'WhyNote-frame-'))
const app = path.resolve(__dirname, '..')
const exe = path.join(tmp, 'WindowChecks.exe')
const opt = { cwd: tmp, windowsHide: true, timeout: 30000, stdio: 'inherit' }
fs.writeFileSync(path.join(tmp, 'test-only'), '')
fs.cpSync(path.join(app, 'ui'), path.join(tmp, 'app/ui'), { recursive: true })
for (const file of [
  'Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll',
])
  fs.copyFileSync(path.join(app, 'lib', file), path.join(tmp, file))
execFileSync(
  path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
  [
    '/nologo',
    '/platform:x64',
    '/target:exe',
    '/main:WindowChecks',
    '/out:' + exe,
    '/reference:System.Security.dll,System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll,System.IO.Compression.dll,Microsoft.VisualBasic.dll',
    '/reference:Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.WinForms.dll',
    path.join(app, 'windows/Library.cs'),
    path.join(app, 'windows/LanServer.cs'),
    path.join(app, 'windows/Updates.cs'),
    path.join(app, 'windows/WhyNote.cs'),
    path.join(__dirname, 'WindowChecks.cs'),
  ],
  opt
)
execFileSync(exe, [], opt)
