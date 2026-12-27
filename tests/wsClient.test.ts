import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RpcError, WsRpcClient } from '../src/api/wsClient'
import { FakeSocket } from './socket'

const url = 'wss://example.test/ws'
let client: WsRpcClient

beforeEach(() => {
  FakeSocket.install()
  vi.useFakeTimers()
  client = new WsRpcClient({ reconnect: false })
})

afterEach(() => {
  client.dispose()
  expect(vi.getTimerCount()).toBe(0)
})

function open(token?: string) {
  client.connect(url, token)
  const ws = FakeSocket.last
  ws.open()
  return ws
}

it('rejects unsafe URLs, catches constructor errors and never forwards raw errors', async () => {
  const status = vi.fn()
  client.onStatus(status)
  expect(() => client.connect('https://example.test')).toThrow()
  expect(FakeSocket.sockets).toHaveLength(0)
  vi.stubGlobal('WebSocket', class { constructor() { throw Error('secret') } })
  client.connect(url, 'secret')
  expect(status).toHaveBeenCalledExactlyOnceWith('error')
  await expect(client.request('x')).rejects.toThrow('not connected')
})

it('isolates and removes listeners, ignores malformed frames and resolves matching RPCs only', async () => {
  const bad = () => { throw Error('broken') }
  const status = vi.fn()
  const message = vi.fn()
  client.onStatus(bad)
  const offStatus = client.onStatus(status)
  client.onMessage(bad)
  const offMessage = client.onMessage(message)
  const ws = open()
  expect(status.mock.calls).toEqual([['connecting'], ['open']])
  const promise = client.request('read', { key: 1 })
  const { id } = ws.call('read')
  for (const frame of [null, false, [], 'x', 1, {}, { id }, { id, ok: 'false', result: 1 },
    { id: 1 }, { id: 'unknown' }, { method: '' }, { method: 42 }, { jsonrpc: '1.0', method: 'old' },
    { type: 'req', method: 'server' }, { type: 'event', id, result: 1 }]) ws.receive(frame)
  ws.onmessage?.({ data: new Blob() })
  ws.onmessage?.({ data: '{' })
  expect(message).not.toHaveBeenCalled()
  ws.receive({ method: 'chat', params: 42 })
  expect(message).toHaveBeenCalledExactlyOnceWith({ method: 'chat', params: 42 })
  offMessage()
  ws.receive({ method: 'other' })
  expect(message).toHaveBeenCalledTimes(1)
  ws.receive({ jsonrpc: '2.0', id, result: null })
  await expect(promise).resolves.toMatchObject({ result: null })
  offStatus()
  ws.close()
  expect(status).toHaveBeenCalledTimes(2)
})

it('authenticates before ready, normalizes Gateway frames and masks error details', async () => {
  const msg = vi.fn()
  client.onMessage(msg)
  const ws = open('hidden')
  expect(ws.url).toBe(url)
  expect(ws.call('connect')).toMatchObject({ params: { auth: { token: 'hidden' } } })
  expect(client.isOpen()).toBe(false)
  ws.receive({ method: 'chat' })
  expect(msg).not.toHaveBeenCalled()
  ws.receive({ type: 'res', id: ws.call('connect').id, ok: true, payload: { type: 'hello-ok' } })
  await Promise.resolve()
  expect(client.isOpen()).toBe(true)
  ws.receive({ type: 'event', event: 'chat', payload: { text: 'hey' } })
  expect(msg).toHaveBeenCalledWith({ method: 'chat', params: { text: 'hey' } })
  const send = client.sendChat('a', 'hi', 'unique', new AbortController().signal)
  expect(ws.call('chat.send')).toMatchObject({ type: 'req', params: { idempotencyKey: 'unique', message: 'hi' } })
  ws.fail('chat.send', { message: 'bad hidden', code: 'DENIED', data: { token: 'a', reason: 'hidden', retry: 3 } })
  await expect(send).rejects.toMatchObject({
    name: 'RpcError', message: 'bad [REDACTED]', code: 'DENIED',
    data: { token: '[REDACTED]', reason: '[REDACTED]', retry: 3 },
  })
})

it('does not reconnect on denied authentication or report an obsolete handshake failure', async () => {
  client = new WsRpcClient()
  const status = vi.fn()
  client.onStatus(status)
  open('first')
  const second = open('second')
  await Promise.resolve()
  expect(status).not.toHaveBeenCalledWith('error')
  second.fail('connect', 'second')
  await Promise.resolve()
  expect(status).toHaveBeenLastCalledWith('error')
  expect(vi.getTimerCount()).toBe(0)
})

it('rejects error-only, ok false and string error frames', async () => {
  const ws = open()
  for (const frame of [{ ok: false }, { error: 'failure' }, { error: { code: -1, message: 'denied' } }]) {
    const promise = client.request('chat')
    ws.receive({ ...frame, id: ws.call('chat').id })
    await expect(promise).rejects.toBeInstanceOf(RpcError)
    if (typeof frame.error === 'object') await expect(promise).rejects.toMatchObject({ code: -1, message: 'denied' })
  }
})

it('drops all queued callbacks and requests belonging to replaced sockets', async () => {
  const msg = vi.fn()
  const status = vi.fn()
  client.onMessage(msg)
  client.onStatus(status)
  const old = open()
  const pending = client.request('read')
  const { onopen, onmessage, onclose, onerror } = old
  const current = open()
  await expect(pending).rejects.toThrow('disconnected')
  expect(old.onclose).toBeNull()
  onclose?.()
  onerror?.()
  onopen?.()
  onmessage?.({ data: '{"method":"chat"}' })
  expect(client.isOpen()).toBe(true)
  expect(msg).not.toHaveBeenCalled()
  expect(status).toHaveBeenCalledTimes(4)
  current.close()
  expect(status).toHaveBeenLastCalledWith('close')
})

it.each(['disconnect', 'close', 'error', 'dispose'])('settles all pending calls on %s', async action => {
  const ws = open()
  const promises = [client.request('a'), client.request('b')]
  if (action === 'disconnect') client.disconnect()
  if (action === 'close') ws.close()
  if (action === 'error') ws.onerror?.()
  if (action === 'dispose') client.dispose()
  for (const call of promises) await expect(call).rejects.toThrow('disconnected')
  expect(vi.getTimerCount()).toBe(0)
  expect(client.isOpen()).toBe(false)
})

it('bounds pending calls and clears abort, serialization, send and timeout paths immediately', async () => {
  client = new WsRpcClient({ maxPending: 1 })
  const ws = open()
  const controller = new AbortController()
  const pending = client.request('wait', {}, 100, controller.signal)
  await expect(client.request('more')).rejects.toThrow('Too many')
  controller.abort()
  await expect(pending).rejects.toThrow('aborted')
  await expect(client.request('already', {}, 1, controller.signal)).rejects.toThrow('aborted')
  await expect(client.request('bigint', 1n)).rejects.toThrow('Could not send')
  vi.spyOn(ws, 'send').mockImplementationOnce(() => { throw Error('sensitive') })
  await expect(client.request('write')).rejects.toThrow('Could not send')
  expect(vi.getTimerCount()).toBe(0)
  const call = client.request('wait', {}, 20)
  vi.advanceTimersByTime(20)
  await expect(call).rejects.toThrow('timeout')
  ws.reply('wait', 'late')
})

it('uses capped exponential backoff with jitter and cancels on manual disconnect', () => {
  const random = vi.spyOn(Math, 'random')
  client = new WsRpcClient({ initialDelayMs: 100, maxDelayMs: 300, jitter: 0.2 })
  open()
  for (const [sample, wait] of [[0.5, 90], [0.5, 180], [0.5, 270], [0.25, 285]] as const) {
    const previous = FakeSocket.last
    random.mockReturnValue(sample)
    previous.close()
    vi.advanceTimersByTime(wait - 1)
    expect(FakeSocket.last).toBe(previous)
    vi.advanceTimersByTime(1)
    expect(FakeSocket.last).not.toBe(previous)
  }
  FakeSocket.last.close()
  client.disconnect()
  vi.advanceTimersByTime(60000)
  expect(FakeSocket.sockets).toHaveLength(5)
})

it('times out a stalled connect, tolerates heartbeat RPC errors and replaces stale sockets', async () => {
  client = new WsRpcClient({ heartbeatMs: 50, initialDelayMs: 10, jitter: 0 })
  client.connect(url)
  vi.advanceTimersByTime(15010)
  expect(FakeSocket.sockets).toHaveLength(2)
  const ws = FakeSocket.last
  ws.open()
  vi.advanceTimersByTime(50)
  ws.fail('health', 'unsupported')
  await vi.advanceTimersByTimeAsync(49)
  expect(ws.sent).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(51)
  expect(ws.readyState).toBe(3)
  vi.advanceTimersByTime(10)
  expect(FakeSocket.sockets).toHaveLength(3)
  FakeSocket.last.open()
  vi.advanceTimersByTime(50)
  client.dispose()
  await Promise.resolve()
})

it('creates unique request IDs on insecure LAN pages', async () => {
  vi.stubGlobal('crypto', {})
  const ws = open()
  const calls = [client.request('one'), client.request('two')]
  expect(ws.call('one').id).not.toEqual(ws.call('two').id)
  ws.reply('one', 1)
  ws.reply('two', 2)
  await Promise.all(calls)
})

it('uses incoming events as proof of liveness during an unanswered probe', async () => {
  client = new WsRpcClient({ heartbeatMs: 100 })
  const ws = open()
  vi.advanceTimersByTime(150)
  expect(ws.call('health')).toBeDefined()
  ws.receive({ method: 'tick' })
  await vi.advanceTimersByTimeAsync(75)
  expect(client.isOpen()).toBe(true)
  expect(ws.sent).toHaveLength(1)
})

it('retries a timed-out handshake and ignores a stale successful handshake', async () => {
  client = new WsRpcClient({ initialDelayMs: 10, jitter: 0 })
  const ws = open('secret')
  await vi.advanceTimersByTimeAsync(10010)
  const next = FakeSocket.last
  expect(next).not.toBe(ws)
  next.open()
  next.reply('connect', {})
  client.disconnect()
  await Promise.resolve()
  expect(client.isOpen()).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('stops reconnecting on policy denial and strips the close reason', () => {
  client = new WsRpcClient()
  const status = vi.fn()
  client.onStatus(status)
  open().onclose?.({ code: 1008, reason: 'sensitive' })
  expect(status).toHaveBeenLastCalledWith('error')
  expect(vi.getTimerCount()).toBe(0)
})

it('reports an error when reconnect is disabled', () => {
  const status = vi.fn()
  client.onStatus(status)
  open().onerror?.()
  expect(status).toHaveBeenLastCalledWith('error')
  expect(vi.getTimerCount()).toBe(0)
})

it('waits for the close code after error and honors policy denial during the handshake', async () => {
  client = new WsRpcClient()
  const status = vi.fn()
  client.onStatus(status)
  const ws = open('secret')
  ws.onerror?.()
  await vi.advanceTimersByTimeAsync(100)
  ws.onclose?.({ code: 1008, reason: 'private' })
  expect(status.mock.calls).toEqual([['connecting'], ['error']])
  expect(vi.getTimerCount()).toBe(0)
  expect(FakeSocket.sockets).toHaveLength(1)
})

it('settles calls on error and retries once if close never arrives', async () => {
  client = new WsRpcClient({ jitter: 0 })
  const ws = open()
  const request = client.request('read')
  ws.onerror?.()
  await expect(request).rejects.toThrow('disconnected')
  expect(client.isOpen()).toBe(false)
  vi.advanceTimersByTime(2000)
  expect(FakeSocket.sockets).toHaveLength(2)
})
