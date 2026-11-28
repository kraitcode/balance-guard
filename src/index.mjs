import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadConfig, saveConfig, logEvent, paths } from './config.mjs'
import { getBalance, resolveKey } from './deepseek.mjs'
import { createProxy } from './proxy.mjs'
import { notify } from './notify.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100

const cfg = loadConfig()
let state = loadState()
let lastError = ''
let lastBalance = null
let updatedAt = 0
let proxyRunning = false
let ticking = false

function loadState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(paths.state, 'utf8'))
    return { history: [], notified: [], pauses: [], ...parsed }
  } catch {
    return { currentDay: '', baseline: 0, spent: 0, lastBalance: null, pausedUntil: null, pauseReason: '', history: [], notified: [], pauses: [] }
  }
}

function saveState() {
  try { fs.writeFileSync(paths.state, JSON.stringify(state, null, 2)) } catch {}
}

const dayKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

function isPaused() {
  const until = state.pausedUntil
  if (!until) return false
  if (until === 'forever') return true
  const time = Date.parse(until)
  if (Number.isNaN(time)) { state.pausedUntil = null; return false }
  if (Date.now() >= time) {
    state.pausedUntil = null
    const reason = state.pauseReason
    state.pauseReason = ''
    saveState()
    logEvent(`pause expired (${reason || 'no reason'}); limit re-enabled`)
    notify('Balance Guard', 'Проектный режим завершён — дневной лимит снова активен.')
    return false
  }
  return true
}

function isBlocked() {
  return !isPaused() && cfg.limitCny > 0 && state.spent >= cfg.limitCny
}

function guardState() {
  return { blocked: isBlocked(), spent: state.spent, limit: cfg.limitCny, paused: isPaused() }
}

async function tick() {
  if (ticking) return
  ticking = true
  try {
    const key = resolveKey(cfg)
    if (!key) { lastError = 'Ключ DeepSeek не найден (ни в конфиге, ни в opencode.db)'; return }
    const balance = await getBalance(key)
    lastBalance = balance
    lastError = ''
    updatedAt = Date.now()

    const today = dayKey()
    const total = round2(balance.total)

    if (state.currentDay !== today) {
      if (state.currentDay) {
        state.history.push({
          date: state.currentDay,
          baseline: round2(state.baseline),
          spent: round2(state.spent),
          limit: cfg.limitCny,
        })
        state.history = state.history.slice(-120)
      }
      state.currentDay = today
      state.baseline = total
      state.spent = 0
      state.notified = []
      logEvent(`new day ${today}; baseline ${total} CNY`)
    }

    // Пополнение баланса не должно считаться отрицательной тратой.
    if (state.lastBalance != null && total > state.lastBalance + 0.004) {
      const delta = round2(total - state.lastBalance)
      state.baseline = round2(state.baseline + delta)
      logEvent(`top-up detected +${delta} CNY`)
    }

    state.lastBalance = total
    if (!state.baseline) state.baseline = total
    state.spent = round2(Math.max(0, state.baseline - total))

    const percent = cfg.limitCny > 0 ? state.spent / cfg.limitCny : 0
    for (const mark of cfg.notifyAt || [0.8, 1]) {
      if (percent >= mark - 1e-9 && !state.notified.includes(mark)) {
        state.notified.push(mark)
        if (mark >= 1) {
          notify('Balance Guard: лимит исчерпан', `Потрачено ${state.spent} ¥ из ${cfg.limitCny} ¥. Запросы блокируются.`)
        } else {
          notify('Balance Guard: 80% лимита', `Потрачено ${state.spent} ¥ из ${cfg.limitCny} ¥ за сегодня.`)
        }
        logEvent(`notify ${Math.round(mark * 100)}% (spent ${state.spent}/${cfg.limitCny})`)
      }
    }

    saveState()
  } catch (error) {
    lastError = String(error?.message || error)
  } finally {
    ticking = false
  }
}

function status() {
  const paused = isPaused()
  const balance = lastBalance?.total ?? state.lastBalance ?? 0
  const now = new Date()
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  return {
    ok: !lastError,
    error: lastError,
    currency: lastBalance?.currency || 'CNY',
    balance: round2(balance),
    baseline: round2(state.baseline),
    spent: round2(state.spent),
    limit: cfg.limitCny,
    percent: cfg.limitCny > 0 ? Math.min(9.99, state.spent / cfg.limitCny) : 0,
    blocked: isBlocked(),
    paused,
    pausedUntil: state.pausedUntil,
    pauseReason: state.pauseReason,
    day: state.currentDay,
    updatedAt,
    resetInMs: Math.max(0, midnight.getTime() - now.getTime()),
    forecastDays: cfg.limitCny > 0 ? Math.floor((balance / cfg.limitCny) * 10) / 10 : null,
    history: state.history.slice(-14).reverse(),
    pauses: (state.pauses || []).slice(-10).reverse(),
    proxy: { enabled: cfg.proxyEnabled === true, running: proxyRunning, port: cfg.proxyPort },
    config: { pollSeconds: cfg.pollSeconds, notifyAt: cfg.notifyAt, keyFromDb: !cfg.key },
  }
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      try { resolve(text ? JSON.parse(text) : {}) } catch { resolve({}) }
    })
    req.on('error', () => resolve({}))
  })
}

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(body)
}

const OPENCODE_CONFIG = path.join(os.homedir(), '.config', 'opencode', 'opencode.json')

function setOpencodeProxy(enabled) {
  if (!fs.existsSync(OPENCODE_CONFIG)) throw new Error('opencode.json не найден')
  const backup = `${OPENCODE_CONFIG}.balance-guard.bak`
  if (!fs.existsSync(backup)) fs.copyFileSync(OPENCODE_CONFIG, backup)
  const json = JSON.parse(fs.readFileSync(OPENCODE_CONFIG, 'utf8').replace(/^\uFEFF/, ''))
  json.provider ||= {}
  json.provider.deepseek ||= {}
  const deepseek = json.provider.deepseek
  deepseek.options ||= {}
  if (enabled) {
    deepseek.options.baseURL = `http://127.0.0.1:${cfg.proxyPort}/v1`
    if (!deepseek.options.apiKey) {
      const key = resolveKey(cfg)
      if (key) deepseek.options.apiKey = key
    }
  } else {
    delete deepseek.options.baseURL
    if (Object.keys(deepseek.options).length === 0) delete deepseek.options
  }
  fs.writeFileSync(OPENCODE_CONFIG, `${JSON.stringify(json, null, 2)}\n`)
  cfg.proxyEnabled = enabled
  saveConfig(cfg)
  logEvent(`opencode proxy ${enabled ? 'enabled' : 'disabled'} (restart OpenCode required)`)
}

function restoreOpencodeConfig() {
  const backup = `${OPENCODE_CONFIG}.balance-guard.bak`
  if (!fs.existsSync(backup)) throw new Error('резервная копия не найдена')
  fs.copyFileSync(backup, OPENCODE_CONFIG)
  cfg.proxyEnabled = false
  saveConfig(cfg)
  logEvent('opencode.json restored from backup')
}

function startPanel() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')

    if (url.pathname === '/' || url.pathname === '/index.html') {
      try {
        const html = fs.readFileSync(path.join(root, 'public', 'index.html'))
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(html)
      } catch (error) {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end(`panel error: ${error.message}`)
      }
      return
    }

    if (url.pathname === '/api/status') return sendJson(res, 200, status())

    if (url.pathname === '/api/refresh') {
      await tick()
      return sendJson(res, 200, status())
    }

    if (url.pathname === '/api/config' && req.method === 'POST') {
      const body = await readBody(req)
      if (body.limitCny !== undefined) {
        const limit = Number(body.limitCny)
        if (!Number.isFinite(limit) || limit < 0 || limit > 10000) return sendJson(res, 400, { error: 'limitCny: 0..10000' })
        cfg.limitCny = round2(limit)
      }
      if (body.pollSeconds !== undefined) {
        const seconds = Number(body.pollSeconds)
        if (!Number.isFinite(seconds) || seconds < 10 || seconds > 3600) return sendJson(res, 400, { error: 'pollSeconds: 10..3600' })
        cfg.pollSeconds = Math.round(seconds)
        scheduleTick()
      }
      if (body.key !== undefined) cfg.key = String(body.key || '').trim()
      saveConfig(cfg)
      logEvent(`config updated: limit=${cfg.limitCny} poll=${cfg.pollSeconds}`)
      return sendJson(res, 200, status())
    }

    if (url.pathname === '/api/pause' && req.method === 'POST') {
      const body = await readBody(req)
      let until = null
      if (body.forever) until = 'forever'
      else if (body.minutes) {
        const minutes = Number(body.minutes)
        if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 60 * 24 * 30) return sendJson(res, 400, { error: 'minutes: 1..43200' })
        until = new Date(Date.now() + minutes * 60000).toISOString()
      } else if (body.until) {
        const time = Date.parse(body.until)
        if (Number.isNaN(time)) return sendJson(res, 400, { error: 'until: invalid date' })
        until = new Date(time).toISOString()
      } else {
        return sendJson(res, 400, { error: 'нужно minutes, until или forever' })
      }
      state.pausedUntil = until
      state.pauseReason = String(body.reason || '').slice(0, 200)
      state.pauses ||= []
      state.pauses.push({ at: new Date().toISOString(), until, reason: state.pauseReason })
      state.pauses = state.pauses.slice(-50)
      saveState()
      logEvent(`limit paused until ${until} (${state.pauseReason || 'no reason'})`)
      return sendJson(res, 200, status())
    }

    if (url.pathname === '/api/resume' && req.method === 'POST') {
      state.pausedUntil = null
      state.pauseReason = ''
      saveState()
      logEvent('limit resumed manually')
      return sendJson(res, 200, status())
    }

    if (url.pathname === '/api/proxy' && req.method === 'POST') {
      const body = await readBody(req)
      try {
        setOpencodeProxy(body.enabled === true)
        return sendJson(res, 200, { ...status(), note: 'Перезапустите OpenCode, чтобы применить.' })
      } catch (error) {
        return sendJson(res, 500, { error: String(error.message || error) })
      }
    }

    if (url.pathname === '/api/proxy/restore' && req.method === 'POST') {
      try {
        restoreOpencodeConfig()
        return sendJson(res, 200, { ...status(), note: 'opencode.json восстановлен из резервной копии.' })
      } catch (error) {
        return sendJson(res, 500, { error: String(error.message || error) })
      }
    }

    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: 'not found' }))
  })

  return new Promise((resolve) => {
    server.once('error', (error) => resolve({ ok: false, error: error.message }))
    server.listen(cfg.panelPort, '127.0.0.1', () => resolve({ ok: true, port: server.address().port, server }))
  })
}

let pollTimer = null
function scheduleTick() {
  if (pollTimer) clearInterval(pollTimer)
  pollTimer = setInterval(tick, Math.max(10, cfg.pollSeconds) * 1000)
}

async function main() {
  isPaused()
  await tick()
  scheduleTick()

  const proxy = createProxy(guardState, cfg.proxyPort)
  const started = await proxy.start()
  proxyRunning = started.ok === true
  if (!proxyRunning) logEvent(`proxy failed to start on ${cfg.proxyPort}: ${started.error}`)

  const panel = await startPanel()
  if (!panel.ok) {
    console.error(`Панель не запустилась на порту ${cfg.panelPort}: ${panel.error}`)
    process.exit(1)
  }

  console.log(`Balance Guard запущен`)
  console.log(`  Панель:      http://127.0.0.1:${panel.port}`)
  console.log(`  Прокси:      http://127.0.0.1:${cfg.proxyPort}/v1 ${proxyRunning ? '' : '(не запущен)'}`)
  console.log(`  Лимит:       ${cfg.limitCny} ¥/день`)
  console.log(`  Данные:      ${paths.dir}`)

  const shutdown = async () => {
    if (pollTimer) clearInterval(pollTimer)
    saveState()
    await proxy.close()
    panel.server.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error) => {
  console.error('Balance Guard упал:', error)
  process.exit(1)
})
