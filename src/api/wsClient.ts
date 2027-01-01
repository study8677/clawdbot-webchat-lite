import { redact, redactText } from '../utils/redact'
import { validateGatewayUrl } from '../utils/url'
import { generateId, isRecord, nonempty } from '../utils/values'

export type RpcRequest<T = unknown> = { id: string; method: string; params?: T }
export type RpcResponse<T = unknown> = { id: string; ok?: boolean; result?: T }
export type RpcNotification<T = unknown> = { method: string; params?: T }
export type ConnectionState = 'connecting' | 'open' | 'reconnecting' | 'close' | 'error'
type Options = {
  reconnect?: boolean
  initialDelayMs?: number
  maxDelayMs?: number
  jitter?: number
  heartbeatMs?: number
  maxPending?: number
}
type Pending = {
  resolve: (response: RpcResponse) => void
  reject: (error: Error) => void
  cleanup: () => void
}

export class RpcError extends Error {
  readonly code?: number | string
  readonly data?: unknown

  constructor(error: unknown, token = '') {
    const detail = isRecord(error) ? error : { message: error }
    super(redactText(nonempty(detail.message) ?? 'RPC failed', token))
    this.name = 'RpcError'
    if (typeof detail.code === 'number') this.code = detail.code
    if (typeof detail.code === 'string') this.code = redactText(detail.code, token)
    this.data = redact(detail.data ?? detail.details, token)
  }
}

function emit<T>(listeners: Set<(value: T) => void>, value: T) {
  for (const listener of listeners) {
    try {
      listener(value)
    } catch {
      // Isolate subscriber failures without logging potentially sensitive input.
    }
  }
}

export class WsRpcClient {
  private readonly options: Required<Options>
  private readonly pending = new Map<string, Pending>()
  private readonly messages = new Set<(msg: RpcNotification) => void>()
  private readonly statuses = new Set<(state: ConnectionState) => void>()
  private ws?: WebSocket
  private url = ''
  private token = ''
  private epoch = 0
  private attempt = 0
  private ready = false
  private gatewayProtocol = false
  private retryTimer?: ReturnType<typeof setTimeout>
  private watchdog?: ReturnType<typeof setTimeout>
  private probe?: AbortController

  constructor(options: Options = {}) {
    this.options = {
      reconnect: true, initialDelayMs: 1000, maxDelayMs: 30000, jitter: 0.25,
      heartbeatMs: 0, maxPending: 100, ...options,
    }
  }

  onMessage(handler: (msg: RpcNotification) => void) {
    this.messages.add(handler)
    return () => this.messages.delete(handler)
  }

  onStatus(handler: (state: ConnectionState) => void) {
    this.statuses.add(handler)
    return () => this.statuses.delete(handler)
  }

  isOpen() {
    return this.ready && this.ws?.readyState === WebSocket.OPEN
  }

  connect(input: string, token = '') {
    const url = validateGatewayUrl(input)
    this.reset()
    this.url = url
    this.token = token.trim()
    this.attempt = 0
    return this.start()
  }

  private start() {
    const epoch = ++this.epoch
    let socket: WebSocket
    try {
      socket = new WebSocket(this.url)
    } catch {
      this.stop('error')
      return false
    }
    this.ws = socket
    let failed = false
    const current = () => this.epoch === epoch && !failed
    const lost = () => {
      if (current()) this.lostConnection()
    }
    this.watchdog = setTimeout(lost, 15000)
    socket.onclose = event => {
      if (this.epoch !== epoch) return
      if (event?.code === 1008) this.stop('error')
      else this.lostConnection()
    }
    socket.onerror = () => {
      if (!current()) return
      if (!this.options.reconnect) return this.stop('error')
      // Only close carries the policy code. Quiesce immediately, but allow
      // close to decide whether to retry, with a fallback for missing events.
      failed = true
      this.cancelRequests()
      this.watchdog = setTimeout(() => {
        if (this.epoch === epoch) this.lostConnection()
      }, 1000)
    }
    socket.onmessage = event => {
      if (current()) this.receive(event.data)
    }
    socket.onopen = async () => {
      if (!current()) return
      clearTimeout(this.watchdog)
      if (this.token) {
        try {
          const hello = await this.send('connect', {
            minProtocol: 3, maxProtocol: 4,
            client: { id: 'webchat', version: '1.0', platform: 'web', mode: 'webchat' },
            role: 'operator', scopes: ['operator.read', 'operator.write'],
            auth: { token: this.token },
          })
          if (current()) this.gatewayProtocol = isRecord(hello.result) && hello.result.type === 'hello-ok'
        } catch (error) {
          if (!current()) return
          if (error instanceof RpcError) this.stop('error')
          else this.lostConnection()
          return
        }
        if (!current()) return
      }
      this.ready = true
      this.attempt = 0
      this.armHeartbeat()
      emit(this.statuses, 'open')
    }
    emit(this.statuses, 'connecting')
    return true
  }

  private armHeartbeat() {
    const delay = this.options.heartbeatMs
    if (!delay || !this.ready) return
    // Any valid inbound traffic proves liveness, even without a health reply.
    this.probe?.abort()
    this.probe = undefined
    clearTimeout(this.watchdog)
    const epoch = this.epoch
    this.watchdog = setTimeout(() => {
      if (this.epoch !== epoch) return
      const probe = new AbortController()
      this.probe = probe
      this.request('health', {}, delay, probe.signal).catch(() => {
        if (this.epoch === epoch && !probe.signal.aborted) this.lostConnection()
      })
    }, delay)
  }

  private lostConnection() {
    if (!this.options.reconnect) return this.stop('close')
    this.reset()
    const { initialDelayMs, maxDelayMs, jitter } = this.options
    const base = initialDelayMs * 2 ** Math.min(this.attempt++, 30)
    const delay = Math.min(maxDelayMs, base) * (1 - Math.random() * Math.min(1, Math.max(0, jitter)))
    const epoch = this.epoch
    this.retryTimer = setTimeout(() => {
      if (this.epoch === epoch) this.start()
    }, delay)
    emit(this.statuses, 'reconnecting')
  }

  private cancelRequests() {
    this.ready = false
    clearTimeout(this.watchdog)
    this.probe?.abort()
    this.probe = undefined
    for (const entry of this.pending.values()) {
      entry.cleanup()
      entry.reject(new Error('WebSocket disconnected'))
    }
  }

  private reset() {
    ++this.epoch
    this.gatewayProtocol = false
    clearTimeout(this.retryTimer)
    this.cancelRequests()
    const socket = this.ws
    this.ws = undefined
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
      socket.close()
    }
  }

  private stop(state: 'error' | 'close') {
    this.reset()
    this.token = ''
    this.url = ''
    emit(this.statuses, state)
  }

  disconnect() {
    this.stop('close')
  }

  dispose() {
    this.statuses.clear()
    this.messages.clear()
    this.disconnect()
  }

  private receive(raw: unknown) {
    if (typeof raw !== 'string') return
    let frame: unknown
    try {
      frame = JSON.parse(raw)
    } catch {
      return
    }
    if (!isRecord(frame) || ('jsonrpc' in frame && frame.jsonrpc !== '2.0')) return
    if ('id' in frame) {
      if (typeof frame.id !== 'string' || ('type' in frame && frame.type !== 'res')) return
      const entry = this.pending.get(frame.id)
      if (!entry) return
      const failed = frame.ok === false || frame.error != null
      if (!failed && (('ok' in frame && frame.ok !== true) ||
          (frame.ok !== true && !('result' in frame)))) return
      entry.cleanup()
      this.armHeartbeat()
      if (failed) {
        entry.reject(new RpcError(frame.error ?? frame, this.token))
      } else {
        entry.resolve({
          id: frame.id, ok: true, result: 'result' in frame ? frame.result : frame.payload,
        })
      }
      return
    }
    if (!this.ready || ('type' in frame && frame.type !== 'event')) return
    const method = nonempty(frame.type === 'event' ? frame.event : frame.method)
    if (!method) return
    this.armHeartbeat()
    emit(this.messages, { method, params: frame.type === 'event' ? frame.payload : frame.params })
  }

  sendChat(sessionKey: string, text: string, clientId: string, signal: AbortSignal) {
    const params = this.gatewayProtocol
      ? { sessionKey, message: text, idempotencyKey: clientId }
      : { sessionKey, text, clientId }
    return this.request('chat.send', params, 10000, signal)
  }

  request(method: string, params?: unknown, timeoutMs = 10000, signal?: AbortSignal) {
    if (!this.isOpen()) return Promise.reject(new Error('WebSocket is not connected'))
    return this.send(method, params, timeoutMs, signal)
  }

  private send(method: string, params?: unknown, timeoutMs = 10000, signal?: AbortSignal) {
    return new Promise<RpcResponse>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('RPC aborted'))
      if (this.pending.size >= this.options.maxPending) return reject(new Error('Too many pending RPCs'))
      const id = generateId()
      const cleanup = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        this.pending.delete(id)
      }
      const fail = (message: string) => {
        cleanup()
        reject(new Error(message))
      }
      const abort = () => fail('RPC aborted')
      const timer = setTimeout(() => fail('RPC timeout'), timeoutMs)
      signal?.addEventListener('abort', abort, { once: true })
      this.pending.set(id, { resolve, reject, cleanup })
      try {
        const request: RpcRequest & { type?: string } = { id, method, params }
        if (this.token) request.type = 'req'
        this.ws!.send(JSON.stringify(request))
      } catch {
        fail('Could not send RPC')
      }
    })
  }
}
