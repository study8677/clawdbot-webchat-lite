import { useEffect, useRef } from 'react'
import type { Chat } from '../hooks/useChat'
import { MessageText } from './MessageText'

export function ChatPanel({ chat }: { chat: Chat }) {
  const composing = useRef(false)
  const transcript = useRef<HTMLDivElement>(null)
  const follow = useRef(true)

  useEffect(() => {
    follow.current = true
  }, [chat.session])

  useEffect(() => {
    const list = transcript.current
    if (list && follow.current) list.scrollTop = list.scrollHeight
  }, [chat.messages])

  return <section className="panel chat">
    <div className="row">
      <h2>{chat.session}</h2>
      <button type="button" disabled={!chat.connected} onClick={chat.loadHistory}>Load History</button>
    </div>
    <div ref={transcript} className="messages" role="log" aria-label="Messages"
      onScroll={({ currentTarget: list }) => {
        follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 64
      }}>
      {!chat.messages.length && <p>{chat.connected ? 'No messages yet.' : 'Connect to load this conversation.'}</p>}
      {chat.messages.map(message => <article className={'msg ' + message.role} key={message.key}>
        <small>{message.role}</small>
        <MessageText text={message.text} />
      </article>)}
    </div>
    {chat.connected && chat.error && <div role="alert">{chat.error}</div>}
    <label htmlFor="message">Message</label>
    <textarea id="message" rows={3} value={chat.draft} readOnly={chat.sending}
      placeholder="Type a message…" aria-describedby="keys"
      onChange={event => chat.edit(event.target.value)}
      onCompositionStart={() => { composing.current = true }}
      onCompositionEnd={() => { composing.current = false }}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.shiftKey || composing.current ||
          event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        event.preventDefault()
        if (!event.repeat) void chat.send()
      }} />
    <div className="row">
      <small id="keys">Enter to send · Shift+Enter for a new line</small>
      {chat.canAbort && <button type="button" onClick={chat.abort}>Abort</button>}
      <button className="primary" type="button" onClick={chat.send}
        disabled={!chat.connected || !chat.draft.trim() || chat.sending}>
        {chat.sending ? 'Sending…' : chat.retry ? 'Retry' : 'Send'}
      </button>
    </div>
  </section>
}
