import { vi } from 'vitest'
import type { RpcRequest } from '../src/api/wsClient'

export class FakeSocket {
  static OPEN = 1
  static sockets: FakeSocket[] = []
  static install() {
    FakeSocket.sockets = []
    vi.stubGlobal('WebSocket', FakeSocket)
  }
  static get last() {
    return FakeSocket.sockets.at(-1)!
  }

  url: string
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose: ((event?: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  sent: RpcRequest<Record<string, unknown>>[] = []

  constructor(url: string) {
    this.url = url
    FakeSocket.sockets.push(this)
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  call(method: string) {
    const request = this.sent.filter(req => req.method === method).at(-1)
    if (!request) throw new Error('No request for ' + method)
    return request
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) })
  }
  reply(method: string, result: unknown) {
    this.receive({ id: this.call(method).id, result })
  }
  fail(method: string, error: unknown) {
    this.receive({ id: this.call(method).id, ok: false, error })
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
}
