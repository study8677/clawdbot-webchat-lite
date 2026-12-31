import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { WsRpcClient } from '../api/wsClient'
import type { ConnectionState, RpcNotification } from '../api/wsClient'
import { appendMessage, applyEvent, finishStream, mergeHistory, normalizeEvent, parseHistory } from '../utils/message'
import type { Message } from '../utils/message'
import { formatLog } from '../utils/redact'
import { parseSessions } from '../utils/session'
import type { Session } from '../utils/session'
import { generateId, isRecord, nonempty } from '../utils/values'

export function useChat() {
  const [client] = useState(() => new WsRpcClient({ heartbeatMs: 30000 }))
  const [status, setStatus] = useState<ConnectionState>('close')
  const [error, setError] = useState('')
  const [sessions, setSessions] = useState<Session[]>([])
  const [session, setSession] = useState('main')
  const [messages, setMessages] = useState<Message[]>([])
  const [debug, setDebug] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [retryId, setRetryId] = useState('')
  const [runId, setRunId] = useState('')
  const active = useRef(session)
  const sequence = useRef({ history: 0, sessions: 0 })
  const outgoing = useRef<{ controller: AbortController; id: string; finishedRun?: string } | null>(null)
  const token = useRef('')

  async function loadSessions() {
    const seq = ++sequence.current.sessions
    try {
      const { result } = await client.request('sessions.list', { limit: 50 })
      if (seq === sequence.current.sessions) setSessions(parseSessions(result))
    } catch (err) {
      if (seq === sequence.current.sessions) setError('Sessions error: ' + String(err))
    }
  }

  async function loadHistory() {
    const seq = ++sequence.current.history
    try {
      const { result } = await client.request('chat.history', { sessionKey: active.current })
      if (seq !== sequence.current.history) return
      const history = parseHistory(result, seq)
      setMessages(prev => mergeHistory(history, prev, messages))
    } catch (err) {
      if (seq === sequence.current.history) setError('History error: ' + String(err))
    }
  }

  function select(key: string) {
    if (!key || key === active.current) return
    active.current = key
    ++sequence.current.history
    outgoing.current?.controller.abort()
    setSession(key)
    setMessages([])
    setError('')
    setSending(false)
    setRunId('')
    setDraft('')
    setRetryId('')
    if (client.isOpen()) void loadHistory()
  }

  const onMessage = useEffectEvent((notification: RpcNotification) => {
    if (debug) {
      const entry = formatLog(notification, token.current)
      setLog(prev => [entry, ...prev].slice(0, 200))
    }
    const { params, method } = notification
    if (!/^chat(?:\.|$)/i.test(method) || !isRecord(params) || params.sessionKey !== active.current) return
    const event = normalizeEvent(params, generateId(), method)
    setMessages(prev => applyEvent(prev, event))
    if (params.state === 'error' || method === 'chat.error') setError('The Gateway could not finish the reply.')
    if (event.terminal) {
      if (outgoing.current) outgoing.current.finishedRun = event.runId ?? ''
      setRunId(current => !event.runId || current === event.runId ? '' : current)
    } else if (event.streaming && event.runId) {
      setRunId(event.runId)
    }
  })

  const onStatus = useEffectEvent((state: ConnectionState) => {
    setStatus(state)
    setError('')
    if (state === 'open') {
      void loadSessions()
      void loadHistory()
      return
    }
    ++sequence.current.history
    ++sequence.current.sessions
    setRunId('')
    if (state === 'close' || state === 'error') {
      token.current = ''
      outgoing.current?.controller.abort()
      setSending(false)
      setRetryId('')
      setDraft('')
      setLog([])
      setMessages([])
      setSessions([])
      if (state === 'error') setError('Connection failed. Check the Gateway address and token.')
    }
  })

  useEffect(() => {
    const requests = sequence.current
    client.onMessage(msg => onMessage(msg))
    client.onStatus(state => onStatus(state))
    return () => {
      ++requests.history
      ++requests.sessions
      outgoing.current?.controller.abort()
      client.dispose()
    }
  }, [client])

  function connect(url: string, secret: string) {
    token.current = secret.trim()
    try {
      return client.connect(url, secret)
    } catch (err) {
      token.current = ''
      setError(String(err))
      return false
    }
  }

  async function send() {
    const text = draft.trim()
    if (!text || !client.isOpen() || outgoing.current) return
    const controller = new AbortController()
    const id = retryId || generateId()
    outgoing.current = { controller, id }
    setSending(true)
    setError('')
    setMessages(prev => appendMessage(prev, {
      key: id, clientId: id, role: 'user', text, optimistic: true, live: true,
    }))
    try {
      const { result } = await client.sendChat(active.current, text, id, controller.signal)
      if (controller.signal.aborted) return
      setDraft('')
      setRetryId('')
      const confirmedRun = isRecord(result) ? nonempty(result.runId) : undefined
      setMessages(prev => prev.map(item => item.role === 'user' && item.clientId === id
        ? { ...item, optimistic: false, runId: item.runId ?? confirmedRun }
        : item))
      // Some gateways deliver the final event before acknowledging the send.
      const finished = outgoing.current.finishedRun
      if (confirmedRun && finished !== '' && finished !== confirmedRun) setRunId(confirmedRun)
    } catch (err) {
      if (controller.signal.aborted) return
      setMessages(prev => prev.filter(m => m.key !== id || !m.optimistic))
      setRetryId(id)
      setError('Send failed: ' + String(err))
    } finally {
      outgoing.current = null
      if (!controller.signal.aborted) setSending(false)
    }
  }

  async function abort() {
    const key = active.current
    if (outgoing.current) {
      const { controller, id } = outgoing.current
      controller.abort()
      setMessages(prev => prev.filter(m => m.key !== id || !m.optimistic))
      setSending(false)
    }
    setRunId('')
    try {
      await client.request('chat.abort', { sessionKey: key, runId: runId || undefined })
      if (key === active.current) setMessages(prev => finishStream(prev, runId))
    } catch (err) {
      if (key === active.current && client.isOpen()) setError('Abort failed: ' + String(err))
    }
  }

  return {
    status, connected: status === 'open', error, connect, disconnect: () => client.disconnect(),
    sessions, loadSessions, session, select, messages, loadHistory, draft, sending,
    edit: (text: string) => { setDraft(text); setRetryId('') },
    send, retry: !!retryId, abort, canAbort: sending || !!runId,
    debug, setDebug, log, clearLog: () => setLog([]),
  }
}

export type Chat = ReturnType<typeof useChat>
