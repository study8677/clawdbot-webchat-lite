# Clawdbot WebChat Lite

[English](./README_en.md)

<p align="center">
  <img src="./assets/banner.svg" alt="Clawdbot WebChat Lite" width="800" />
</p>

可自行部署的轻量聊天客户端，浏览器通过 WebSocket 直连兼容的 Clawdbot Gateway。运行时仅依赖 React 和 React DOM。

## 快速开始

请使用 Node 22.x（至少 22.22.2）或 24.x（至少 24.15.0）及 npm。

```sh
npm ci
npm run dev
```

打开 Vite 输出的本地地址，填写可信的 Gateway 地址（例如 `wss://gateway.example.org/ws`），按需输入令牌，点击 **Connect**。默认地址为 `ws://127.0.0.1:18789/ws`。部署时运行 `npm run build`，通过 HTTPS 提供 `dist/` 中的静态文件。可用 `npm run preview` 在本地预览构建结果。

## 聊天与会话

- 连接成功后自动加载会话列表和当前会话的历史记录。初始会话键为 `main`。支持按键名或标签搜索、置顶和一键切换。手动输入会话键后，点击 **Open** 或按回车确认，输入过程中不会发起请求。
- 按 Enter 发送，Shift+Enter 换行。输入法选词时按回车不会误发。发送失败后保留草稿，点击 **Retry** 会沿用原客户端消息 ID。**Abort** 可请求网关停止生成。如果服务器不支持去重，发送结果不明确时请先检查历史记录再重试。
- 客户端会合并流式片段、结构化文本和历史消息，保留最近 500 条消息，每条接收的消息最多显示 65,536 个字符。
- 意外断线后自动重连，重试间隔按指数增长并加入随机抖动，最长 30 秒。空闲 30 秒后发送 `health` 探测，再过 30 秒仍无响应或有效事件则重新连接。点击 **Disconnect** 或 **Cancel connection** 会停止重试，并清除令牌、消息、草稿和调试记录。

## 网关兼容性

未填写令牌时，客户端直接发送原有的 `{ id, method, params }` 请求。填写令牌后，客户端先通过 `connect` 请求的 `params.auth.token` 进行认证，成功后才发起聊天请求。支持含 `result` 的响应和通过 `payload` 携带数据的网关 `res` / `event` 帧。若握手返回 `hello-ok`，则 `chat.send` 使用 `message` 和 `idempotencyKey` 字段。原有格式使用 `text` 和 `clientId`。

网关需支持 `sessions.list`、`chat.history` 和 `chat.send`。实时聊天事件的 `sessionKey` 需与当前会话一致。稳定的消息 ID 或运行 ID 有助于流式拼接和回显去重。停止生成需要网关支持 `chat.abort`。客户端支持仅使用令牌的握手，未实现设备签名或配对。请对照[网关握手文档](https://docs.openclaw.ai/gateway/protocol/handshake)确认部署是否兼容。如需通过请求头认证，请使用可信且有访问控制的反向代理。

## 安全与隐私

- 远程连接请用 **WSS**。普通 WS 会以明文传输对话和认证数据。HTTPS 页面仅允许 WSS。网关地址不得包含用户凭据、查询参数或片段。请勿将密钥写入路径、预设名称或会话键。
- 令牌输入框会遮盖内容，令牌仅在内存中保留以便重连，不写入浏览器存储或 WebSocket 地址。仅预设 ID、名称、地址及置顶的会话键会保存在本地。存储可用时，启动过程会移除旧预设中的凭据字段并丢弃不安全的地址。建议轮换曾经暴露的凭据。
- 消息按纯文本渲染，只允许点击 HTTP、HTTPS 和 mailto 链接。生产页面设置了内容安全策略，并禁止发送来源网址。
- 调试日志默认关闭。勾选 **Enable log** 后，仅在内存中保存最近 200 条脱敏通知，每条最多 4,096 个字符。自动脱敏无法识别自由文本中的所有隐私信息。分享前请人工检查，用完点击 **Clear** 清除。

## 离线测试与持续集成

安装依赖后，测试在 jsdom 中使用模拟 WebSocket，无需连接真实网关。

| 命令 | 用途 |
| --- | --- |
| `npm run lint` | ESLint 检查，警告数必须为零 |
| `npm run typecheck` | 严格检查应用、测试和工具配置的 TypeScript 类型 |
| `npm test` | 运行一次 Vitest |
| `npm run test:watch` | 开发时监听并重跑测试 |
| `npm run test:coverage` | 运行 V8 覆盖率检查，报告输出到 `coverage/` |
| `npm run build` | 检查类型并将生产文件构建到 `dist/` |

每次推送或创建、更新拉取请求时，[GitHub Actions](./.github/workflows/ci.yml) 会分别使用 Node 22 和 24 执行 `npm ci`、代码规范检查、类型检查、覆盖率测试及构建。语句、行、函数和分支覆盖率均须达到 90%。
