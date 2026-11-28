import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const dir = process.env.BALANCE_GUARD_HOME
  || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'), 'balance-guard')

export const paths = {
  dir,
  config: path.join(dir, 'config.json'),
  state: path.join(dir, 'state.json'),
  log: path.join(dir, 'events.log'),
}

const defaults = {
  limitCny: 2,
  pollSeconds: 60,
  panelPort: 18950,
  proxyPort: 18960,
  key: '',
  notifyAt: [0.8, 1],
  proxyEnabled: false,
}

export function loadConfig() {
  fs.mkdirSync(dir, { recursive: true })
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(paths.config, 'utf8')) }
  } catch {
    return { ...defaults }
  }
}

export function saveConfig(cfg) {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(paths.config, JSON.stringify(cfg, null, 2))
}

export function logEvent(line) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(paths.log, `${new Date().toISOString()} ${line}\n`)
  } catch {}
}
