import { ChatPanel } from './components/ChatPanel'
import { ConnectionPanel } from './components/ConnectionPanel'
import { SessionList } from './components/SessionList'
import { useChat } from './hooks/useChat'
import './App.css'

const labels = {
  close: 'Disconnected', open: 'Connected', connecting: 'Connecting…',
  reconnecting: 'Connection lost. Reconnecting…', error: 'Connection failed',
}

export default function App() {
  const chat = useChat()
  return <main>
    <header className="row">
      <h1>Clawdbot WebChat Lite</h1>
      <span role="status" className={chat.status}>{labels[chat.status]}</span>
    </header>
    <div className="workspace">
      <aside>
        <ConnectionPanel chat={chat} />
        <SessionList chat={chat} />
      </aside>
      <ChatPanel chat={chat} />
    </div>
    <section className="panel debug">
      <div className="row">
        <h2>Notifications (debug)</h2>
        <label>
          <input type="checkbox" checked={chat.debug}
            onChange={event => chat.setDebug(event.target.checked)} /> Enable log
        </label>
        <button type="button" onClick={chat.clearLog}>Clear</button>
      </div>
      {chat.debug && <pre aria-label="Notifications">{chat.log.join('\n')}</pre>}
    </section>
  </main>
}
