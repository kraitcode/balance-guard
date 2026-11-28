# Balance Guard

[Русский](README.md) | **English**

**A daily spend limit for the DeepSeek API.** It watches your real balance, tracks today's spend, warns you and — optionally — hard-blocks requests once the limit is reached.

[![license](https://img.shields.io/badge/license-MIT-4b6fff)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22-2f9e63)](package.json)
[![deps](https://img.shields.io/badge/dependencies-zero-7da1de)](package.json)
[![tests](https://github.com/kraitcode/balance-guard/actions/workflows/tests.yml/badge.svg)](https://github.com/kraitcode/balance-guard/actions/workflows/tests.yml)

---

## Why

API keys have a habit of burning through your balance unnoticed: long sessions, huge contexts, cache misses. Balance Guard sets a clear daily ceiling and does not let you exceed it even by accident.

- **Accurate data source** — the official `GET /user/balance`, not local estimates.
- **Daily limit** — for example 2 ¥ or 3 ¥ per day.
- **Project mode** — temporarily disable the limit; it comes back on its own.
- **Hard block** — a local proxy returns `429` once the limit is reached.
- **Windows notifications** at 80% and 100%.
- **Per-day history** and a forecast of how many days your balance will last.
- **Zero dependencies** — only Node.js.

## Requirements

- Node.js **22+**
- An official DeepSeek API key (CNY or USD balance — whichever exists is used)

The key is optional: by default it is picked up from the local OpenCode database (`credential`, active DeepSeek). Or set your own in `config.json` → `key`.

## Quick start

```bat
git clone https://github.com/kraitcode/balance-guard.git
cd balance-guard
start.cmd
```

Or without the script:

```bat
node src/index.mjs
```

Panel: **http://127.0.0.1:18950**

## How spend is calculated

1. Every N seconds (60 by default) the balance is fetched.
2. On the first fetch of the day the current balance becomes the **day baseline**.
3. `spent today = baseline − current balance`.
4. Top-ups are detected automatically — the baseline shifts up, so spend never goes negative.
5. At midnight the counter resets and the previous day goes into history.

> The API returns the balance with **0.01 ¥** precision, so spend is tracked in 0.01 ¥ steps.

## Project mode

Buttons in the panel: **1 hour / 4 hours / until 08:00 / forever**, a custom duration in minutes, and a reason for the journal.

- the limit is disabled, but spend keeps being tracked;
- when the period ends the limit re-enables itself and a notification appears;
- "Restore limit" removes the pause immediately.

## Hard block

A local proxy at `http://127.0.0.1:18960/v1` forwards requests to `api.deepseek.com`:

| State | Behaviour |
|---|---|
| below the limit | normal operation, streaming (SSE) preserved |
| above the limit | POST → `429`, code `daily_limit_reached`, clear message |
| always | GET (`/models`, `/user/balance`) is never blocked |

The **"Enable proxy"** button writes `baseURL` into `~/.config/opencode/opencode.json` for the `deepseek` provider and keeps a backup at `opencode.json.balance-guard.bak`. After enabling, **restart OpenCode**. The **"Revert opencode.json"** button restores everything.

Limitations:

- only traffic going through the proxy (i.e. through OpenCode) is blocked;
- other apps using the same key bypass the block, but their spend still shows in the balance and counts toward the daily total.

## Data & privacy

`%LOCALAPPDATA%\balance-guard\` (Linux/macOS — `~/.local/share/balance-guard/`):

| File | Contents |
|---|---|
| `config.json` | limit, poll interval, ports, key (if set manually) |
| `state.json` | day baseline, spend, history, pauses |
| `events.log` | event journal |

Everything is stored locally. Only balance requests to `api.deepseek.com` and proxy traffic leave the machine. The key is never logged and never leaves your computer.

## Autostart

Create a shortcut to `start-silent.vbs` and place it in
`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`.

## Configuration

`config.json`:

```json
{
  "limitCny": 2,
  "pollSeconds": 60,
  "panelPort": 18950,
  "proxyPort": 18960,
  "key": "",
  "notifyAt": [0.8, 1],
  "proxyEnabled": false
}
```

`limitCny: 0` — no limit.

## Tests

```bat
npm test
```

They verify: `429` when blocked, GET passthrough, normal forwarding when not blocked.

## License

[MIT](LICENSE)
