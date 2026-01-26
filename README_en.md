# Clawdbot WebChat Lite

[中文](./README.md)

**A lightweight, self-hostable, China-friendly web client for Clawdbot.**  
No new channels required — it connects directly to the Gateway WebSocket for reliable chat.

## Why this exists
- **Minimal**: focus on chat + sessions only
- **Self-hosted**: run locally or on a domestic server
- **Multi-device sync**: powered by Gateway sessions

## Highlights
- Connect to Gateway (URL + token/password)
- Session list (`sessions.list`)
- Message history & send (`chat.history` / `chat.send`)
- Real-time WS notifications
- Auth presets (saved locally)

## Quick start
```bash
cd clawdbot-webchat-lite
npm install
npm run dev
```

## Notes
- This client connects directly to the Gateway WebSocket.
- If your Gateway requires auth via headers, use a reverse proxy to inject headers or include a token in the WS URL query.

## Who is it for
- Clawdbot users in **restricted/slow networks**
- Developers who want a **tiny open-source client**

## Roadmap
- PWA (offline cache / installable)
- Session search & pin
- Multi-Gateway switch

---
If you like this project, please star it and open PRs.
