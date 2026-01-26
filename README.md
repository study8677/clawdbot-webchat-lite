# Clawdbot WebChat Lite

[English](./README_en.md)

**一个轻量、可自部署、国内可用的 Clawdbot 聊天客户端。**  
无需新建频道，直接连接 Gateway WebSocket，就能在浏览器里稳定对话。

## 为什么做这个？
- **极简**：只做对话与会话管理
- **可自部署**：本地/国内服务器都可跑
- **多端同步**：依赖 Gateway 会话模型，天然同步

## 功能亮点
- 连接 Gateway（URL + token/password）
- 会话列表（sessions.list）
- 消息历史与发送（chat.history / chat.send）
- 实时推送（WS 通知）
- 认证预设（本地保存）

## 快速开始
```bash
cd clawdbot-webchat-lite
npm install
npm run dev
```

## 使用说明
- 客户端直接连接 Gateway WebSocket。
- 若 Gateway 需要 header 认证，可用反向代理注入 header，或在 WS URL 中携带 token。

## 适合谁用
- 想要**更友好国内网络环境**的 Clawdbot 用户
- 想要**轻量开源客户端**的开发者

## 路线图
- PWA（离线缓存/桌面安装）
- 会话搜索与收藏
- 多 Gateway 切换

---
如果你喜欢这个项目，欢迎 Star / PR。
