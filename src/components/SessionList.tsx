import { useMemo, useState } from 'react'
import type { Chat } from '../hooks/useChat'
import { visibleSessions } from '../utils/session'
import { loadPins, savePins } from '../utils/storage'

export function SessionList({ chat }: { chat: Chat }) {
  const [query, setQuery] = useState('')
  const [key, setKey] = useState(chat.session)
  const [pins, setPins] = useState(() => new Set(loadPins()))
  const [saved, setSaved] = useState(true)
  const sessions = useMemo(() => visibleSessions(chat.sessions, pins, query), [chat.sessions, pins, query])

  function toggle(id: string) {
    const next = new Set(pins)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPins(next)
    setSaved(savePins([...next]))
  }

  return <section className="panel">
    <div className="row">
      <h2>Sessions</h2>
      <button type="button" disabled={!chat.connected} onClick={chat.loadSessions}>Load Sessions</button>
    </div>
    <form onSubmit={event => {
      event.preventDefault()
      chat.select(key.trim())
    }}>
      <label htmlFor="session">Session key</label>
      <div className="row">
        <input id="session" value={key} onChange={event => setKey(event.target.value)} />
        <button type="submit" disabled={!key.trim() || key.trim() === chat.session}>Open</button>
      </div>
    </form>
    <label htmlFor="search">Search</label>
    <input id="search" type="search" placeholder="Key or label" value={query}
      onChange={event => setQuery(event.target.value)} />
    {!saved && <small role="alert">Pins could not be saved.</small>}
    <div className="sessions">
      {sessions.length === 0 && (
        <small>{chat.sessions.length === 0 ? 'No sessions loaded' : 'No matching sessions'}</small>
      )}
      {sessions.map(s => <div className="row" key={s.key}>
        <button type="button" className="session" aria-current={chat.session === s.key}
          onClick={() => { setKey(s.key); chat.select(s.key) }}>
          {s.key}{s.label && <small>{s.label}</small>}
        </button>
        <button type="button" aria-label={`Pin ${s.key}`} aria-pressed={pins.has(s.key)} onClick={() => toggle(s.key)}>
          {pins.has(s.key) && '✓ '}Pin
        </button>
      </div>)}
    </div>
  </section>
}
