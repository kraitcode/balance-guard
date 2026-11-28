import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const OPENCODE_DB = path.join(os.homedir(), '.local', 'share', 'opencode', 'opencode.db')

let sqlite = null
try {
  sqlite = await import('node:sqlite')
} catch {}

/**
 * Реальный баланс с официального API DeepSeek.
 * https://api-docs.deepseek.com/api/get-user-balance
 */
export async function getBalance(key) {
  const response = await fetch('https://api.deepseek.com/user/balance', {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`DeepSeek balance API ${response.status}${text ? `: ${text.slice(0, 160)}` : ''}`)
  }
  const body = await response.json()
  const infos = Array.isArray(body.balance_infos) ? body.balance_infos : []
  const info = infos.find(item => item.currency === 'CNY') || infos[0] || {}
  return {
    available: body.is_available === true,
    currency: info.currency || 'CNY',
    total: Number(info.total_balance ?? 0),
    granted: Number(info.granted_balance ?? 0),
    toppedUp: Number(info.topped_up_balance ?? 0),
  }
}

/** Ключ из локальной базы OpenCode (активный коннектор DeepSeek). */
export function keyFromOpencodeDb() {
  if (!sqlite || !fs.existsSync(OPENCODE_DB)) return ''
  let db
  try {
    db = new sqlite.DatabaseSync(OPENCODE_DB, { readOnly: true })
    const row = db.prepare(
      "select value from credential where integration_id='deepseek' and active=1 order by time_updated desc limit 1",
    ).get()
    if (!row?.value) return ''
    const parsed = JSON.parse(row.value)
    return typeof parsed.key === 'string' ? parsed.key : ''
  } catch {
    return ''
  } finally {
    try { db?.close() } catch {}
  }
}

export function resolveKey(cfg) {
  return (cfg.key && String(cfg.key).trim()) || keyFromOpencodeDb()
}
