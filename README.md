# Clawdbot WebChat Lite

[English](./README_en.md)

一个轻量、可自部署的 Web 客户端，直接连接 Clawdbot Gateway WebSocket。

## 目标（MVP）
- 连接 Gateway（URL + token/password）
- 会话列表
- 消息历史
- 发送消息
- 实时更新
- 多端同步（依赖 Gateway）

## 范围
本项目 **仅前端**（不含独立后端），通过 `chat.history` / `chat.send` / `chat.inject` 与 Gateway 交互。

## 使用
```bash
cd clawdbot-webchat-lite
npm install
npm run dev
```

## 说明
- 客户端直接连接 Gateway WebSocket。
- 若 Gateway 需要 header 认证，可用反向代理注入 header，或在 WS URL 中携带 token 参数。

## 下一步
- 增加会话列表（`sessions.list`）
- 增加认证预设（token/password）
- PWA 支持（可选）
