import http from 'node:http'
import https from 'node:https'

const TARGET = 'https://api.deepseek.com'

/**
 * Прокси к api.deepseek.com. Пропускает потоковые ответы как есть,
 * но при исчерпанном дневном лимите отвечает 429 на любые POST.
 */
export function createProxy(getGuardState, port) {
  const target = new URL(TARGET)

  const server = http.createServer((req, res) => {
    const state = getGuardState()

    if (state.blocked && req.method !== 'GET' && req.method !== 'HEAD') {
      const body = JSON.stringify({
        error: {
          message: `Дневной лимит Balance Guard исчерпан: потрачено ${Number(state.spent).toFixed(2)} ¥ из ${Number(state.limit).toFixed(2)} ¥. `
            + 'Отключите лимит в панели http://127.0.0.1:18950, если это большой проект.',
          type: 'balance_guard_daily_limit',
          code: 'daily_limit_reached',
        },
      })
      res.writeHead(429, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) })
      res.end(body)
      return
    }

    const headers = { ...req.headers, host: target.host }
    const upstream = https.request({
      protocol: 'https:',
      hostname: target.hostname,
      port: target.port || 443,
      path: req.url,
      method: req.method,
      headers,
    }, (upstreamResponse) => {
      res.writeHead(upstreamResponse.statusCode || 502, upstreamResponse.headers)
      upstreamResponse.pipe(res)
    })

    upstream.on('error', (error) => {
      if (!res.headersSent) {
        const body = JSON.stringify({ error: { message: `balance-guard proxy: ${error.message}`, type: 'balance_guard_proxy' } })
        res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
        res.end(body)
      } else {
        res.destroy()
      }
    })

    req.pipe(upstream)
  })

  return {
    start() {
      return new Promise((resolve) => {
        server.once('error', (error) => resolve({ ok: false, error: error.message }))
        server.listen(port, '127.0.0.1', () => resolve({ ok: true, port: server.address().port }))
      })
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
