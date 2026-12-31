# Clawdbot WebChat Lite

[中文](./README.md)

<p align="center">
  <img src="./assets/banner.svg" alt="Clawdbot WebChat Lite" width="800" />
</p>

A self-hosted React client for chatting directly with a compatible Clawdbot WebSocket Gateway. React and React DOM are the only runtime dependencies.

## Get started

Use Node 22.22.2+ on the 22.x line or Node 24.15+ on the 24.x line, with npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Enter a trusted Gateway address such as `wss://gateway.example.org/ws`, optionally enter a token, and choose **Connect**. The default address is `ws://127.0.0.1:18789/ws`. Build with `npm run build` and serve the contents of `dist/` over HTTPS. Use `npm run preview` to check the build locally.

## Chat and sessions

- Connecting loads the session list and history for the active key, initially `main`. Search by key or label, pin frequently used sessions, or enter a key and press **Open** or Enter. Typing alone makes no requests.
- Enter sends and Shift+Enter adds a newline. Enter during IME composition confirms the candidate. Failed sends keep the draft. **Retry** reuses the client ID. **Abort** asks the Gateway to stop the run. Check history before retrying an uncertain delivery if the server does not deduplicate.
- Streaming chunks and structured text blocks appear in the conversation. History merges with live messages. The view keeps up to 500 messages and limits incoming text to 65,536 characters per message.
- Dropped connections retry with exponential backoff and jitter up to 30 seconds. After 30 seconds of inactivity the client probes `health`. Another 30 seconds without a reply or valid event triggers reconnection. **Disconnect** or **Cancel connection** stops retries and clears the token, messages, draft and debug entries.

## Gateway compatibility

Without a token the client sends the original `{ id, method, params }` requests directly. With a token it sends a `connect` request containing `params.auth.token` and waits for success before any chat RPC. It accepts `result` responses and Gateway `res` / `event` frames with `payload`. A `hello-ok` response selects `message` and `idempotencyKey` for `chat.send`. The original format uses `text` and `clientId`.

The server must support `sessions.list`, `chat.history`, and `chat.send`. Live chat events need a matching `sessionKey`. Stable message IDs or run IDs improve streaming and echo reconciliation. Stopping a run requires `chat.abort`. This client supports token-only handshakes. It does not sign device challenges or pair devices. Check your deployment against the [Gateway handshake reference](https://docs.openclaw.ai/gateway/protocol/handshake). For header-based authentication use a trusted, access-controlled reverse proxy.

## Security and privacy

- Use **WSS** for remote connections. Plain WS exposes chat and authentication traffic to the network. HTTPS pages require WSS. Addresses containing credentials, queries or fragments are rejected. Keep secrets out of paths, preset names and session keys.
- The masked token stays in memory for reconnects. It never enters browser storage or the WebSocket URL. Only preset IDs, names, addresses and pinned session keys persist in local storage. Startup strips legacy credential fields and drops unsafe preset URLs when storage is accessible. Rotate any previously exposed credentials.
- Messages render as plain text with links limited to HTTP, HTTPS and mailto. Production HTML sets a restrictive content security policy and suppresses referrers.
- **Enable log** starts in-memory notification logging. The latest 200 entries are redacted and limited to 4,096 characters each. Redaction cannot identify every private detail in free text. Review before sharing and use **Clear** when done.

## Offline tests and CI

After installation, tests run in jsdom against a fake WebSocket without a live Gateway.

| Command | Purpose |
| --- | --- |
| `npm run lint` | ESLint with zero warnings allowed |
| `npm run typecheck` | Strict TypeScript checks for the app, tests and tooling |
| `npm test` | Run Vitest once |
| `npm run test:watch` | Watch tests during development |
| `npm run test:coverage` | Run V8 coverage and generate the report under `coverage/` |
| `npm run build` | Typecheck and build production files in `dist/` |

[GitHub Actions](./.github/workflows/ci.yml) runs `npm ci`, lint, typecheck, coverage and build on every push and pull request with Node 22 and 24. Statements, lines, functions and branches must each reach 90%.
