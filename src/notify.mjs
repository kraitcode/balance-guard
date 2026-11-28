import { spawn } from 'node:child_process'

const quote = (value) => String(value).replace(/[\r\n]+/g, ' ').replace(/'/g, "''")

/** Всплывающее уведомление Windows без сторонних пакетов. */
export function notify(title, text) {
  if (process.platform !== 'win32') return
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '$n = New-Object System.Windows.Forms.NotifyIcon',
    '$n.Icon = [System.Drawing.SystemIcons]::Warning',
    '$n.Visible = $true',
    `$n.ShowBalloonTip(10000, '${quote(title)}', '${quote(text)}', [System.Windows.Forms.ToolTipIcon]::Warning)`,
    'Start-Sleep -Seconds 10',
    '$n.Dispose()',
  ].join('; ')
  try {
    spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', script], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref()
  } catch {}
}
