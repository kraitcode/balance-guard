import http from 'node:http'
import { createProxy } from '../src/proxy.mjs'

const request = (port, method, path) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path, method, headers: { 'content-type': 'application/json' } }, (res) => {
    let body = ''
    res.on('data', (chunk) => { body += chunk })
    res.on('end', () => resolve({ status: res.statusCode, body }))
  })
  req.on('error', reject)
  req.end(method === 'POST' ? '{}' : undefined)
})

const assert = (condition, message) => {
  if (!condition) { console.error('FAIL:', message); process.exitCode = 1 } else { console.log('ok -', message) }
}

// 1. Заблокированное состояние: POST должен получить 429 с нашим кодом.
const blocked = createProxy(() => ({ blocked: true, spent: 2.5, limit: 2 }), 0)
const blockedStarted = await blocked.start()
const code1 = await request(blockedStarted.port, 'POST', '/v1/chat/completions')
assert(code1.status === 429, `POST при блокировке → 429 (получено ${code1.status})`)
assert(code1.body.includes('daily_limit_reached'), 'в теле есть код daily_limit_reached')
assert(code1.body.includes('2.50'), 'в сообщении видно потраченную сумму')
const code1get = await request(blockedStarted.port, 'GET', '/v1/models')
assert(code1get.status !== 429, `GET при блокировке не блокируется (получено ${code1get.status})`)
await blocked.close()

// 2. Свободное состояние: POST проксируется на upstream (без ключа будет 401, но не 429).
const free = createProxy(() => ({ blocked: false, spent: 0, limit: 2 }), 0)
const freeStarted = await free.start()
const code2 = await request(freeStarted.port, 'POST', '/v1/chat/completions')
assert(code2.status !== 429, `POST без блокировки проксируется (получено ${code2.status})`)
await free.close()

console.log(process.exitCode ? 'НЕКОТОРЫЕ ТЕСТЫ УПАЛИ' : 'все тесты прошли')
