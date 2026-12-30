import { useEffect, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import "./App.css";
import { WsRpcClient, type RpcNotification } from "./api/wsClient";

type Message = {
  id?: string;
  role?: string;
  text?: string;
  raw?: unknown;
};

type SessionItem = {
  key: string;
  label?: string;
};

type Preset = {
  id: string;
  name: string;
  gatewayUrl: string;
  token?: string;
  password?: string;
};

type ChatNotification = {
  sessionKey?: string;
  message?: Message;
  text?: string;
};

const PRESET_KEY = "clawdbot.webchat.presets";
const PIN_KEY = "clawdbot.webchat.pins";

function buildWsUrl(base: string, token?: string) {
  if (!token) return base;
  const url = new URL(base);
  url.searchParams.set("token", token);
  return url.toString();
}

function loadPresets(): Preset[] {
  try {
    const raw = localStorage.getItem(PRESET_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as Preset[];
  } catch {
    return [];
  }
}

function savePresets(presets: Preset[]) {
  localStorage.setItem(PRESET_KEY, JSON.stringify(presets));
}

function loadPins(): string[] {
  try {
    const raw = localStorage.getItem(PIN_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as string[];
  } catch {
    return [];
  }
}

function savePins(pins: string[]) {
  localStorage.setItem(PIN_KEY, JSON.stringify(pins));
}

function isPlainEnter(event: ReactKeyboardEvent<HTMLInputElement>) {
  if (event.key !== "Enter") return false;
  // IME composition (and the legacy keyCode 229 signal) confirms text; it must not submit.
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false;
  if (event.repeat || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
  return true;
}

export default function App() {
  const client = useMemo(() => new WsRpcClient(), []);
  const [gatewayUrl, setGatewayUrl] = useState("ws://127.0.0.1:18789/ws");
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [presetName, setPresetName] = useState("");
  const [presets, setPresets] = useState<Preset[]>(() => loadPresets());
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [sessionKey, setSessionKey] = useState("main");
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [pinned, setPinned] = useState<string[]>(() => loadPins());
  const [sessionFilter, setSessionFilter] = useState("");
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [lastError, setLastError] = useState<string>("");
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    const unsub = client.onMessage((msg: RpcNotification) => {
      const payload = msg.params as ChatNotification | undefined;
      const method = msg.method || "";

      if (payload?.sessionKey && payload.sessionKey === sessionKey) {
        if (payload.message) {
          setMessages((prev) => [...prev, payload.message!]);
        } else if (payload.text) {
          setMessages((prev) => [...prev, { role: "assistant", text: payload.text }]);
        }
      }

      if (method.toLowerCase().includes("chat")) {
        setLog((prev) => [JSON.stringify(msg), ...prev].slice(0, 50));
      }
    });

    const unsubStatus = client.onStatus((state) => {
      if (state === "open") {
        setConnected(true);
        setLastError("");
      }
      if (state === "close") {
        setConnected(false);
        setLastError("Disconnected from Gateway");
      }
      if (state === "error") {
        setLastError("WebSocket error");
      }
    });

    return () => {
      unsub();
      unsubStatus();
    };
  }, [client, sessionKey]);

  const connect = () => {
    const url = buildWsUrl(gatewayUrl, token || undefined);
    setLastError("");
    client.connect(url);
    const interval = window.setInterval(() => {
      setConnected(client.isOpen());
      if (client.isOpen()) window.clearInterval(interval);
    }, 200);
  };

  const disconnect = () => {
    client.disconnect();
    setConnected(false);
    setLastError("");
  };

  const loadSessions = async () => {
    try {
      const res = await client.request("sessions.list", { limit: 50 });
      const items = (res.result as { sessions?: Array<{ key: string; label?: string }> })?.sessions ?? [];
      setSessions(items.map((s) => ({ key: s.key, label: s.label })));
    } catch (err) {
      setLastError(`Sessions error: ${String(err)}`);
      setLog((prev) => [`sessions error: ${String(err)}`, ...prev].slice(0, 50));
    }
  };

  const loadHistory = async () => {
    try {
      const res = await client.request("chat.history", { sessionKey });
      const items = (res.result as { messages?: Message[] })?.messages ?? [];
      setMessages(items.map((m) => ({ ...m, raw: m })));
    } catch (err) {
      setLastError(`History error: ${String(err)}`);
      setLog((prev) => [`history error: ${String(err)}`, ...prev].slice(0, 50));
    }
  };

  const savePreset = () => {
    if (!presetName.trim()) return;
    const next: Preset = {
      id: crypto.randomUUID(),
      name: presetName.trim(),
      gatewayUrl,
      token: token || undefined,
      password: password || undefined,
    };
    const updated = [next, ...presets].slice(0, 10);
    setPresets(updated);
    savePresets(updated);
    setPresetName("");
  };

  const applyPreset = (id: string) => {
    setSelectedPresetId(id);
    const preset = presets.find((p) => p.id === id);
    if (!preset) return;
    setGatewayUrl(preset.gatewayUrl);
    setToken(preset.token ?? "");
    setPassword(preset.password ?? "");
  };

  const removePreset = (id: string) => {
    const updated = presets.filter((p) => p.id !== id);
    setPresets(updated);
    savePresets(updated);
    if (selectedPresetId === id) setSelectedPresetId("");
  };

  const togglePin = (key: string) => {
    const next = pinned.includes(key)
      ? pinned.filter((k) => k !== key)
      : [key, ...pinned];
    setPinned(next);
    savePins(next);
  };

  const send = async () => {
    if (!input.trim()) return;
    const text = input.trim();
    setInput("");

    setMessages((prev) => [...prev, { role: "user", text }]);

    try {
      await client.request("chat.send", { sessionKey, text });
    } catch (err) {
      setLastError(`Send error: ${String(err)}`);
      setLog((prev) => [`send error: ${String(err)}`, ...prev].slice(0, 50));
    }
  };

  const onComposerKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!isPlainEnter(event)) return;
    if (!connected || !input.trim()) return;
    event.preventDefault();
    void send();
  };

  useEffect(() => {
    if (!connected) return;
    loadHistory();
  }, [sessionKey]);

  return (
    <div className="app">
      <header className="header">
        <h1>Clawdbot WebChat Lite</h1>
      </header>

      <section className="panel">
        <h2>Auth presets</h2>
        <div className="row">
          <label>Preset</label>
          <div className="row-inline">
            <select value={selectedPresetId} onChange={(e) => applyPreset(e.target.value)}>
              <option value="">Select preset</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button onClick={() => removePreset(selectedPresetId)} disabled={!selectedPresetId}>
              Remove
            </button>
          </div>
        </div>
        <div className="row">
          <label>Preset name</label>
          <div className="row-inline">
            <input value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="My Gateway" />
            <button onClick={savePreset}>Save preset</button>
          </div>
        </div>
        <div className="row">
          <label>Gateway WS URL</label>
          <input value={gatewayUrl} onChange={(e) => setGatewayUrl(e.target.value)} />
        </div>
        <div className="row">
          <label>Token (optional)</label>
          <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="token" />
        </div>
        <div className="row">
          <label>Password (optional)</label>
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="password"
            type="password"
          />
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
          <button onClick={loadSessions} disabled={!connected}>
            Load Sessions
          </button>
          <button onClick={loadHistory} disabled={!connected}>
            Load History
          </button>
        </div>
        <p className="note">
          If your Gateway requires auth via headers, use a reverse proxy to inject headers. Token query is a
          convenience only. Password is stored locally for presets.
        </p>
      </section>

      <section className="panel">
        <h2>Sessions</h2>
        <div className="row">
          <label>Search</label>
          <input
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            placeholder="Search by key/label"
          />
        </div>
        <div className="sessions">
          {sessions.length === 0 ? (
            <div className="muted">No sessions loaded</div>
          ) : (
            sessions
              .filter((s) => {
                if (!sessionFilter.trim()) return true;
                const q = sessionFilter.toLowerCase();
                return s.key.toLowerCase().includes(q) || (s.label ?? "").toLowerCase().includes(q);
              })
              .sort((a, b) => {
                const ap = pinned.includes(a.key) ? 0 : 1;
                const bp = pinned.includes(b.key) ? 0 : 1;
                return ap - bp;
              })
              .map((s) => (
                <div key={s.key} className={`session ${pinned.includes(s.key) ? "pinned" : ""}`}>
                  <div className="session-main" onClick={() => setSessionKey(s.key)}>
                    <div className="session-key">{s.key}</div>
                    {s.label ? <div className="session-label">{s.label}</div> : null}
                  </div>
                  <button className="pin" onClick={() => togglePin(s.key)}>
                    {pinned.includes(s.key) ? "Unpin" : "Pin"}
                  </button>
                </div>
              ))
          )}
        </div>
      </section>

      <section className="chat">
        {lastError ? <div className="error">{lastError}</div> : null}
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
            onKeyDown={onComposerKeyDown}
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
