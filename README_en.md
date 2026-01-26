# Clawdbot WebChat Lite

[中文](./README.md)

A lightweight, self-hostable web client that connects directly to the Clawdbot Gateway WebSocket.

## Goals (MVP)
- Connect to Gateway (URL + token/password)
- Session list
- Message history
- Send message
- Real-time updates
- Multi-device sync via Gateway

## Scope
This project is **front-end only** (no separate backend). It talks to the Gateway WebSocket using `chat.history`, `chat.send`, and `chat.inject`.

## Setup
```bash
cd clawdbot-webchat-lite
npm install
npm run dev
```

## Notes
- This client connects directly to the Gateway WebSocket and calls `chat.history` / `chat.send`.
- If your Gateway requires auth via headers, use a reverse proxy to inject headers or include a token in the WS URL query.

## Next steps
- Add session list (`sessions.list`)
- Add auth presets (token/password)
- PWA support (optional)
