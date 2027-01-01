import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { WsRpcClient } from '../api/wsClient'
import type { ConnectionState, RpcNotification } from '../api/wsClient'
import { appendMessage, applyEvent, finishStream, mergeHistory, normalizeEvent, parseHistory } from '../utils/message'
import type { Message } from '../utils/message'
import { formatLog } from '../utils/redact'
import { parseSessions } from '../utils/session'
import type { Session } from '../utils/session'
import { generateId, isRecord, nonempty } from '../utils/values'

type Requests = Partial<Record<'history' | 'sessions' | 'stop', AbortController>>

function replaceRequest(requests: Requests, kind: keyof Requests) {
  requests[kind]?.abort()
  const controller = new AbortController()
  requests[kind] = controller
  return controller.signal
}

function cancelRequests(requests: Requests) {
  for (const controller of Object.values(requests)) controller.abort()
}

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
  const historyId = useRef(0)
  const requests = useRef<Requests>({})
  const outgoing = useRef<{ controller: AbortController; id: string; finishedRuns: Set<string> } | null>(null)
  const token = useRef('')

  async function loadSessions() {
    const signal = replaceRequest(requests.current, 'sessions')
    try {
      const { result } = await client.request('sessions.list', { limit: 50 }, undefined, signal)
      if (signal.aborted) return
      setSessions(parseSessions(result))
      setError(current => current.startsWith('Sessions error: ') ? '' : current)
    } catch (err) {
      if (!signal.aborted) setError('Sessions error: ' + String(err))
    }
  }

  async function loadHistory() {
    const signal = replaceRequest(requests.current, 'history')
    try {
      const { result } = await client.request('chat.history', { sessionKey: active.current }, undefined, signal)
      if (signal.aborted) return
      const history = parseHistory(result, ++historyId.current)
      setMessages(prev => mergeHistory(history, prev, messages))
    } catch (err) {
      if (!signal.aborted) setError('History error: ' + String(err))
    }
  }

  function select(key: string) {
    if (!key || key === active.current) return
    active.current = key
    requests.current.history?.abort()
    requests.current.stop?.abort()
    outgoing.current?.controller.abort()
    outgoing.current = null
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
      outgoing.current?.finishedRuns.add(event.runId ?? '')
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
    cancelRequests(requests.current)
    setRunId('')
    if (state === 'reconnecting') {
      setMessages(prev => prev.map(item => item.streaming ? { ...item, streaming: false } : item))
    }
    if (state === 'close' || state === 'error') {
      token.current = ''
      outgoing.current?.controller.abort()
      outgoing.current = null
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
    const pending = requests.current
    client.onMessage(msg => onMessage(msg))
    client.onStatus(state => onStatus(state))
    return () => {
      cancelRequests(pending)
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
    requests.current.stop?.abort()
    const controller = new AbortController()
    const id = retryId || generateId()
    const finishedRuns = new Set<string>()
    outgoing.current = { controller, id, finishedRuns }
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
      if (confirmedRun && !finishedRuns.has('') && !finishedRuns.has(confirmedRun)) setRunId(confirmedRun)
    } catch (err) {
      if (controller.signal.aborted) return
      setMessages(prev => prev.filter(m => m.key !== id || !m.optimistic))
      setRetryId(id)
      setError('Send failed: ' + String(err))
    } finally {
      if (outgoing.current?.controller === controller) {
        outgoing.current = null
        setSending(false)
      }
    }
  }

  const abortRun = runId || messages.findLast(item => item.live && item.streaming && item.runId)?.runId

  async function abort() {
    const signal = replaceRequest(requests.current, 'stop')
    if (outgoing.current) {
      const { controller, id } = outgoing.current
      controller.abort()
      outgoing.current = null
      setMessages(prev => prev.filter(m => m.key !== id || !m.optimistic))
      setSending(false)
    }
    // End the local turn now. A delayed acknowledgement may arrive during a new reply.
    setMessages(prev => finishStream(prev, abortRun))
    setRunId('')
    try {
      await client.request('chat.abort', { sessionKey: active.current, runId: abortRun }, undefined, signal)
    } catch (err) {
      if (!signal.aborted && client.isOpen()) setError('Abort failed: ' + String(err))
    }
  }

  return {
    status, connected: status === 'open', error, connect, disconnect: () => client.disconnect(),
    sessions, loadSessions, session, select, messages, loadHistory, draft, sending,
    edit: (text: string) => { setDraft(text); setRetryId('') },
    send, retry: !!retryId, abort, canAbort: sending || !!abortRun,
    debug, setDebug, log, clearLog: () => setLog([]),
  }
}

export type Chat = ReturnType<typeof useChat>
