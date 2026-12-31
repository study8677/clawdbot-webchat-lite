import { useEffect, useRef, useState } from 'react'
import type { Chat } from '../hooks/useChat'
import { MessageText } from './MessageText'

const BOTTOM_THRESHOLD = 64

export function ChatPanel({ chat }: { chat: Chat }) {
  const composing = useRef(false)
  const transcript = useRef<HTMLDivElement>(null)
  const lastKey = chat.messages.at(-1)?.key ?? null
  const [isFollowing, setIsFollowing] = useState(true)
  const [seen, setSeen] = useState<{ session: string; lastKey: string | null }>({
    session: chat.session,
    lastKey,
  })

  if (seen.session !== chat.session) {
    setSeen({ session: chat.session, lastKey })
    if (!isFollowing) setIsFollowing(true)
  } else if (isFollowing && seen.lastKey !== lastKey) {
    setSeen({ session: chat.session, lastKey })
  }

  const hasNew =
    !isFollowing && seen.session === chat.session && lastKey !== null && lastKey !== seen.lastKey

  useEffect(() => {
    const list = transcript.current
    if (list && isFollowing) list.scrollTop = list.scrollHeight
  }, [chat.messages, chat.session, isFollowing])

  const jumpToLatest = () => {
    const list = transcript.current
    setIsFollowing(true)
    setSeen({ session: chat.session, lastKey })
    if (list) list.scrollTop = list.scrollHeight
  }

  return <section className="panel chat">
    <div className="row">
      <h2>{chat.session}</h2>
      <button type="button" disabled={!chat.connected} onClick={chat.loadHistory}>Load History</button>
    </div>
    <div className="messages-wrap">
      <div ref={transcript} className="messages" role="log" aria-label="Messages"
        onScroll={({ currentTarget: list }) => {
          const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < BOTTOM_THRESHOLD
          setIsFollowing(atBottom)
          if (atBottom) setSeen({ session: chat.session, lastKey })
        }}>
        {!chat.messages.length && <p>{chat.connected ? 'No messages yet.' : 'Connect to load this conversation.'}</p>}
        {chat.messages.map(message => <article className={'msg ' + message.role} key={message.key}>
          <small>{message.role}</small>
          <MessageText text={message.text} />
        </article>)}
      </div>
      {hasNew && (
        <button type="button" className="jump-latest" onClick={jumpToLatest}>
          Jump to latest
        </button>
      )}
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
