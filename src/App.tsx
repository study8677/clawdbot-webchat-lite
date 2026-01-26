import { useEffect, useMemo, useState } from "react";
import "./App.css";
import { WsRpcClient, RpcNotification } from "./api/wsClient";

type Message = {
  id?: string;
  role?: string;
  text?: string;
  raw?: unknown;
};

function buildWsUrl(base: string, token?: string) {
  if (!token) return base;
  const url = new URL(base);
  url.searchParams.set("token", token);
  return url.toString();
}

export default function App() {
  const client = useMemo(() => new WsRpcClient(), []);
  const [gatewayUrl, setGatewayUrl] = useState("ws://127.0.0.1:18789/ws");
  const [token, setToken] = useState("");
  const [sessionKey, setSessionKey] = useState("main");
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    const unsub = client.onMessage((msg: RpcNotification) => {
      setLog((prev) => [JSON.stringify(msg), ...prev].slice(0, 50));
    });
    return () => unsub();
  }, [client]);

  const connect = () => {
    const url = buildWsUrl(gatewayUrl, token || undefined);
    client.connect(url);
    const interval = window.setInterval(() => {
      setConnected(client.isOpen());
      if (client.isOpen()) window.clearInterval(interval);
    }, 200);
  };

  const disconnect = () => {
    client.disconnect();
    setConnected(false);
  };

  const loadHistory = async () => {
    try {
      const res = await client.request("chat.history", { sessionKey });
      const items = (res.result as { messages?: Message[] })?.messages ?? [];
      setMessages(items.map((m) => ({ ...m, raw: m })));
    } catch (err) {
      setLog((prev) => [`history error: ${String(err)}`, ...prev].slice(0, 50));
    }
  };

  const send = async () => {
    if (!input.trim()) return;
    const text = input.trim();
    setInput("");

    setMessages((prev) => [...prev, { role: "user", text }]);

    try {
      await client.request("chat.send", { sessionKey, text });
    } catch (err) {
      setLog((prev) => [`send error: ${String(err)}`, ...prev].slice(0, 50));
    }
  };

  return (
    <div className="app">
      <header className="header">
        <h1>Clawdbot WebChat Lite</h1>
      </header>

      <section className="panel">
        <div className="row">
          <label>Gateway WS URL</label>
          <input value={gatewayUrl} onChange={(e) => setGatewayUrl(e.target.value)} />
        </div>
        <div className="row">
          <label>Token (optional)</label>
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="token" />
        </div>
        <div className="row">
          <label>Session Key</label>
          <input value={sessionKey} onChange={(e) => setSessionKey(e.target.value)} />
        </div>
        <div className="row actions">
          <button onClick={connect} disabled={connected}>
            Connect
          </button>
          <button onClick={disconnect} disabled={!connected}>
            Disconnect
          </button>
          <button onClick={loadHistory} disabled={!connected}>
            Load History
          </button>
        </div>
        <p className="note">
          If your Gateway requires auth via headers, you may need a reverse proxy to
          inject headers. Token query is a convenience only.
        </p>
      </section>

      <section className="chat">
        <div className="messages">
          {messages.map((m, idx) => (
            <div key={idx} className={`msg ${m.role || "system"}`}>
              <div className="role">{m.role ?? "system"}</div>
              <div className="text">{m.text ?? JSON.stringify(m.raw)}</div>
            </div>
          ))}
        </div>
        <div className="composer">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a message..."
          />
          <button onClick={send} disabled={!connected}>
            Send
          </button>
        </div>
      </section>

      <section className="panel log">
        <h2>Notifications (debug)</h2>
        <pre>{log.join("\n\n")}</pre>
      </section>
    </div>
  );
}
