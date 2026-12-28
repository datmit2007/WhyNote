$ErrorActionPreference='Stop'
$root=Split-Path (Split-Path $PSScriptRoot)
$lib=Join-Path $root 'app\lib'
$flags=@('/nologo','/optimize+','/platform:x64','/target:winexe',"/win32icon:$PSScriptRoot\WhyNote.ico","/out:$root\WhyNote.exe",
'/reference:System.Security.dll,System.Windows.Forms.dll,System.Drawing.dll,System.Web.Extensions.dll,System.IO.Compression.dll,Microsoft.VisualBasic.dll',
"/reference:$lib\Microsoft.Web.WebView2.Core.dll","/reference:$lib\Microsoft.Web.WebView2.WinForms.dll")
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" @flags "$PSScriptRoot\WhyNote.cs" "$PSScriptRoot\Library.cs" "$PSScriptRoot\LanServer.cs" "$PSScriptRoot\Updates.cs"
if($LASTEXITCODE -ne 0){throw 'Build failed'}
