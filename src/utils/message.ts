import { isRecord, nonempty } from './values'

const MAX_MESSAGES = 500
const MAX_CHARS = 65536

export function normalizeRole(role: unknown) {
  return role === 'user' || role === 'assistant' || role === 'tool' ? role : 'system'
}

export type Message = {
  key: string
  role: ReturnType<typeof normalizeRole>
  text: string
  id?: string
  runId?: string
  clientId?: string
  optimistic?: boolean
  streaming?: boolean
  delta?: boolean
  live?: boolean
}

function contentText(value: unknown) {
  if (typeof value === 'string') return value || undefined
  if (isRecord(value)) return typeof value.text === 'string' && value.text.length ? value.text : undefined
  if (!Array.isArray(value)) return undefined
  return value.filter(isRecord).map(block => typeof block.text === 'string' ? block.text : '').join('') || undefined
}

type ChatEvent = {
  runId?: string
  terminal: boolean
  streaming: boolean
  message?: Message
}

export function normalizeEvent(value: Record<string, unknown>, key: string, method = ''): ChatEvent {
  const body = isRecord(value.message) ? value.message : value
  const runId = nonempty(value.runId) ?? nonempty(body.runId)
  const terminal = value.state === 'final' || value.state === 'aborted' || value.state === 'error' ||
    /^chat\.(final|aborted|error)$/.test(method)
  const chunk = contentText(body.delta) ?? (body !== value ? contentText(value.delta) : undefined)
  const delta = chunk !== undefined || method === 'chat.delta'
  const streaming = !terminal && (delta || value.state === 'delta')
  const event: ChatEvent = { runId, terminal, streaming }
  const text = chunk ?? contentText(body.text) ?? contentText(body.content) ?? contentText(value.message)
  if (text) event.message = {
    key, role: normalizeRole(body.role ?? value.role ?? 'assistant'),
    id: nonempty(body.id) ?? nonempty(value.id),
    clientId: nonempty(body.clientId) ?? nonempty(value.clientId) ??
      nonempty(body.idempotencyKey) ?? nonempty(value.idempotencyKey),
    text: text.slice(0, MAX_CHARS), runId, delta, streaming, live: !!method,
  }
  return event
}

export function normalizeMessage(value: unknown, key: string, method = '') {
  return isRecord(value) ? normalizeEvent(value, key, method).message : undefined
}

function sameMessage(a: Message, b: Message) {
  if (a.role !== b.role) return false
  if (a.id && b.id) return a.id === b.id
  if (a.clientId && b.clientId) return a.clientId === b.clientId
  return !!a.runId && a.runId === b.runId
}

function anonymous(item: Message) {
  return !item.id && !item.runId && !item.clientId
}

// A run can span multiple assistant/tool messages. If the gateway never
// tagged its chunks, only the most recent open reply can be identified.
export function finishStream(items: Message[], runId?: string) {
  const latest = items.findLast(item => item.streaming && (!runId || item.runId === runId))
    ?? items.findLast(item => item.streaming && !item.runId)
  if (!latest) return items
  return items.map(item => item.streaming && (latest.runId ? item.runId === latest.runId : item === latest)
    ? { ...item, streaming: false }
    : item)
}

export function appendMessage(items: Message[], next: Message, terminal = false): Message[] {
  let index = items.findLastIndex(item => sameMessage(item, next))
  if (index < 0 && next.role === 'user' && !next.optimistic) {
    index = items.findLastIndex(item => item.optimistic && item.text === next.text &&
      (!next.clientId || item.clientId === next.clientId))
  }
  if (index < 0 && next.role === 'assistant') {
    index = items.findLastIndex(item => item.role === 'assistant' && item.streaming &&
      (anonymous(item) || anonymous(next)))
  }
  const previous = items[index]
  // A retry can follow a successful echo with a lost acknowledgement.
  if (next.optimistic && previous && !previous.optimistic) return items
  const updated = {
    ...next, delta: false,
    key: previous?.key ?? next.key,
    clientId: next.clientId ?? previous?.clientId,
    id: next.id ?? previous?.id,
    runId: next.runId ?? previous?.runId,
    text: previous && next.delta ? (previous.text + next.text).slice(0, MAX_CHARS) : next.text,
  }
  // Resolve the final's target before replacing its open stream. Otherwise a
  // second lookup can close the next unrelated reply as well.
  const base = terminal && (updated.runId || !previous?.streaming)
    ? finishStream(items, updated.runId) : items
  if (!previous) return [...base, updated].slice(-MAX_MESSAGES)
  return base.map((item, i) => i === index ? updated : item)
}

export function applyEvent(items: Message[], { message, terminal, runId }: ChatEvent) {
  if (message) return appendMessage(items, message, terminal)
  return terminal ? finishStream(items, runId) : items
}

export function parseHistory(value: unknown, requestId = 0) {
  if (!isRecord(value) || !Array.isArray(value.messages)) throw new Error('Invalid history response')
  let history: Message[] = []
  for (const [i, raw] of value.messages.slice(-MAX_MESSAGES).entries()) {
    if (!isRecord(raw)) continue
    history = applyEvent(history, normalizeEvent(raw, `history-${requestId}-${i}`))
  }
  return history
}

// Match occurrences one-to-one. Two identical prompts can be intentional.
export function mergeHistory(history: Message[], current: Message[], atRequest = current) {
  const merged = history.slice()
  const before = new Map(atRequest.map(item => [item.key, item]))
  const used = new Set<number>()
  const tail: Message[] = []
  // Reserve all identified rows before matching any anonymous occurrences by text.
  const matches = current.map(item => {
    const index = history.findIndex((h, i) => !used.has(i) && sameMessage(h, item))
    if (index >= 0) used.add(index)
    return index
  })
  for (const [position, item] of current.entries()) {
    const prior = before.get(item.key)
    const newPrompt = !prior && item.live && item.role === 'user' && item.clientId
    let index = matches[position]!
    if (index < 0 && !newPrompt) {
      index = history.findIndex((h, i) => !used.has(i) && h.role === item.role &&
        h.text === item.text && !(h.id && item.id) && !(h.clientId && item.clientId) && !(h.runId && item.runId))
    }
    const match = history[index]
    if (!match) {
      if (item.live) tail.push(item)
      continue
    }
    used.add(index)
    // An in-flight snapshot can predate the final event. Later refreshes can still apply edits.
    const sameText = item.text === match.text
    const newer = item.live && !sameText && (
      (prior?.text !== item.text && !(item.streaming && match.text.startsWith(item.text))) ||
      (item.streaming && item.text.startsWith(match.text))
    )
    merged[index] = newer ? item : {
      ...match,
      key: item.key,
      id: match.id ?? item.id,
      clientId: match.clientId ?? item.clientId,
      runId: match.runId ?? item.runId,
      live: item.live && item.streaming && sameText || match.live,
      streaming: item.streaming && sameText || match.streaming,
    }
  }
  return [...merged, ...tail].slice(-MAX_MESSAGES)
}
