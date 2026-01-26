# Clawdbot WebChat Lite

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

## Next steps
- Define WS client API shape
- Pick UI stack (React/Vite or Vue/Vite)
- Build basic chat UI
- Add PWA support (optional)
