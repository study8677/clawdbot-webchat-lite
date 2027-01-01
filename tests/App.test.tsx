import { StrictMode } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../src/App'
import { WsRpcClient } from '../src/api/wsClient'
import { ErrorBoundary } from '../src/components/ErrorBoundary'
import { MessageText } from '../src/components/MessageText'
import { FakeSocket } from './socket'

beforeEach(() => FakeSocket.install())

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const field = (name: string) => screen.getByLabelText(name)
const fill = (name: string, value: string) => fireEvent.change(field(name), { target: { value } })
const enter = () => fireEvent.keyDown(field('Message'), { key: 'Enter' })
const sessions = [{ key: 'main' }, { key: 'second', label: 'Project' }, { key: 'third' }]

async function connect() {
  click('Connect')
  const ws = FakeSocket.last
  await act(async () => ws.open())
  expect(screen.getByRole('status')).toHaveTextContent('Connected')
  return ws
}

it('handles invalid addresses, cleartext warning, cancellation, auth failure and disposal under StrictMode', async () => {
  const dispose = vi.spyOn(WsRpcClient.prototype, 'dispose')
  const { unmount } = render(<StrictMode><App /></StrictMode>)
  fill('Gateway WS URL', 'ws://server?token=private')
  click('Connect')
  expect(screen.getByText(/Unencrypted/)).toHaveAttribute('role', 'alert')
  expect(screen.getByText(/without credentials/)).not.toHaveTextContent('private')
  fill('Gateway WS URL', 'wss://server')
  click('Connect')
  expect(field('Gateway WS URL')).toBeDisabled()
  click('Cancel connection')
  expect(FakeSocket.last.readyState).toBe(3)
  fill('Token (optional)', 'hidden')
  click('Connect')
  const ws = FakeSocket.last
  await act(async () => {
    ws.open()
    ws.fail('connect', 'hidden')
  })
  expect(screen.getByRole('alert')).toHaveTextContent('Connection failed')
  expect(screen.getByRole('alert')).not.toHaveTextContent('hidden')
  expect(field('Token (optional)')).toHaveValue('')
  const current = await connect()
  dispose.mockClear()
  unmount()
  expect(dispose).toHaveBeenCalledOnce()
  expect(current.readyState).toBe(3)
  expect(current.onmessage).toBeNull()
})

it('keeps a pasted token through address correction and clears it when connection starts', () => {
  render(<App />)
  fill('Gateway WS URL', 'typo')
  fill('Token (optional)', 'pasted')
  click('Connect')
  expect(FakeSocket.sockets).toHaveLength(0)
  expect(field('Gateway WS URL').closest('section')).toContainElement(screen.getByRole('alert'))
  expect(field('Token (optional)')).toHaveValue('pasted')
  fill('Gateway WS URL', 'wss://gateway.test')
  expect(field('Token (optional)')).toHaveValue('pasted')
  click('Connect')
  expect(field('Token (optional)')).toHaveValue('')
  expect(screen.queryByRole('alert')).toBeNull()
  act(() => FakeSocket.last.open())
  expect(FakeSocket.last.call('connect').params?.auth).toEqual({ token: 'pasted' })
})

it('keeps the token if the WebSocket constructor rejects the address', () => {
  render(<App />)
  vi.stubGlobal('WebSocket', class { constructor() { throw Error() } })
  fill('Token (optional)', 'pasted')
  click('Connect')
  expect(screen.getByRole('alert')).toHaveTextContent('Connection failed')
  expect(field('Token (optional)')).toHaveValue('pasted')
})

it('saves, applies and removes only credential-free presets', () => {
  render(<App />)
  fill('Preset name', ' home ')
  fill('Gateway WS URL', 'bad')
  click('Save preset')
  expect(screen.getByRole('alert')).toHaveTextContent('Use a ws')
  fill('Gateway WS URL', 'wss://example.test/ws')
  fill('Token (optional)', 'secret')
  click('Save preset')
  const raw = localStorage.getItem('clawdbot.webchat.presets')!
  expect(raw).not.toMatch(/token|secret|password/i)
  expect(field('Preset')).toHaveDisplayValue('home')
  fill('Gateway WS URL', 'ws://localhost')
  fill('Preset', JSON.parse(raw)[0].id)
  expect(field('Gateway WS URL')).toHaveValue('wss://example.test/ws')
  expect(field('Token (optional)')).toHaveValue('')
  click('Remove')
  expect(localStorage.getItem('clawdbot.webchat.presets')).toBe('[]')
  expect(button('Remove')).toBeDisabled()
})

it('loads once per selection, ignores late history/list responses and filters inactive events', async () => {
  const user = userEvent.setup()
  render(<App />)
  const ws = await connect()
  const list = ws.call('sessions.list')
  const main = ws.call('chat.history')
  click('Load Sessions')
  await act(async () => {
    ws.reply('sessions.list', { sessions })
    ws.receive({ id: list.id, result: { sessions: [] } })
  })
  await user.clear(field('Session key'))
  await user.type(field('Session key'), 'scratch')
  expect(ws.sent.filter(req => req.method === 'chat.history')).toHaveLength(1)
  click('Open')
  expect(ws.call('chat.history').params).toEqual({ sessionKey: 'scratch' })
  click(/^second/)
  const slow = ws.call('chat.history')
  click('third')
  click('third')
  expect(button('third')).toHaveAttribute('aria-current', 'true')
  await act(async () => {
    ws.receive({ method: 'chat', params: { sessionKey: 'second', text: 'wrong session' } })
    ws.receive({ method: 'chat', params: { sessionKey: 'third', text: 'new arrival' } })
    ws.reply('chat.history', { messages: [{ text: 'third history' }] })
  })
  await act(async () => {
    ws.receive({ id: slow.id, result: { messages: [{ text: 'stale' }] } })
    ws.receive({ id: main.id, error: 'obsolete error' })
  })
  expect(screen.getByRole('log')).toHaveTextContent('third history')
  expect(screen.getByRole('log')).toHaveTextContent('new arrival')
  expect(screen.getByRole('log')).not.toHaveTextContent(/stale|wrong session/)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(ws.sent.filter(req => req.method === 'chat.history')).toHaveLength(4)
  click('Load History')
  await act(async () => ws.fail('chat.history', 'denied'))
  expect(screen.getByRole('alert')).toHaveTextContent('denied')
  expect(screen.getByRole('log')).toHaveTextContent('third history')
  click('Load Sessions')
  await act(async () => ws.fail('sessions.list', 'offline'))
  expect(screen.getByRole('alert')).toHaveTextContent('offline')
  expect(button('third')).toBeEnabled()
})

it('releases pending RPC slots and timeouts when refreshes supersede one another', async () => {
  vi.useFakeTimers()
  render(<App />)
  const ws = await connect()
  const initial = vi.getTimerCount()
  await act(async () => {
    click('Load Sessions')
    click('Load History')
    fill('Session key', 'other')
    click('Open')
  })
  expect(ws.call('chat.history').params).toEqual({ sessionKey: 'other' })
  expect(vi.getTimerCount()).toBe(initial)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps the list on a malformed session refresh and clears the warning on recovery', async () => {
  render(<App />)
  const ws = await connect()
  await act(async () => ws.reply('sessions.list', { sessions }))
  click('third')
  fill('Search', 'i')
  click('Pin third')
  click('Load Sessions')
  await act(async () => ws.reply('sessions.list', { sessions: [null, { label: 'Missing key' }] }))
  expect(screen.getByRole('alert')).toHaveTextContent('Sessions error')
  expect(button('third')).toHaveAttribute('aria-current', 'true')
  expect(button('Pin third')).toHaveAttribute('aria-pressed', 'true')
  expect(field('Search')).toHaveValue('i')
  expect(screen.queryByRole('button', { name: 'Pin second' })).toBeNull()
  click('Load Sessions')
  await act(async () => ws.reply('sessions.list', { sessions: [] }))
  expect(screen.getByText('No matching sessions')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('clears only session refresh errors when the list recovers', async () => {
  render(<App />)
  const ws = await connect()
  await act(async () => ws.fail('sessions.list', 'offline'))
  expect(screen.getByRole('alert')).toHaveTextContent('offline')
  click('Load Sessions')
  await act(async () => ws.reply('sessions.list', { sessions }))
  expect(button('third')).toBeEnabled()
  expect(screen.queryByRole('alert')).toBeNull()
  await act(async () => ws.fail('chat.history', 'denied'))
  click('Load Sessions')
  await act(async () => ws.reply('sessions.list', { sessions }))
  expect(screen.getByRole('alert')).toHaveTextContent('denied')
})

it('persists trimmed, case-insensitive search results as pinned sessions across remount', async () => {
  const view = render(<App />)
  const ws = await connect()
  await act(async () => ws.reply('sessions.list', { sessions }))
  fill('Search', ' proJECT ')
  expect(screen.queryByRole('button', { name: 'main' })).toBeNull()
  expect(button('Pin second')).toHaveAttribute('aria-pressed', 'false')
  click('Pin second')
  expect(button('Pin second')).toHaveAttribute('aria-pressed', 'true')
  view.unmount()
  render(<App />)
  const next = await connect()
  await act(async () => next.reply('sessions.list', { sessions }))
  expect(screen.getAllByRole('button', { name: /main|second|third/ })[0]).toHaveTextContent('second')
  click('Pin second')
  expect(button('Pin second')).toHaveAttribute('aria-pressed', 'false')
  expect(localStorage.getItem('clawdbot.webchat.pins')).toBe('[]')
})

it('reports failed storage writes, keeps local changes and clears notices after recovery', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('QuotaExceededError') })
  render(<App />)
  fill('Preset name', 'temporary')
  click('Save preset')
  expect(screen.getByRole('alert')).toHaveTextContent('Storage unavailable')
  expect(field('Preset')).toHaveDisplayValue('temporary')
  write.mockRestore()
  click('Remove')
  expect(screen.queryByRole('alert')).toBeNull()
  const ws = await connect()
  await act(async () => ws.reply('sessions.list', { sessions }))
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw Error('blocked') })
  click('Pin third')
  expect(screen.getByRole('alert')).toHaveTextContent('Pins could not be saved')
  expect(button('Pin third')).toHaveAttribute('aria-pressed', 'true')
  click('Pin third')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('handles Shift+Enter, IME, whitespace, duplicate sends, failed drafts, retry and user echoes', async () => {
  const user = userEvent.setup()
  render(<App />)
  const ws = await connect()
  const box = field('Message')
  fill('Message', '  ')
  enter()
  expect(button('Send')).toBeDisabled()
  fireEvent.compositionStart(box)
  fill('Message', '  你好')
  enter()
  fireEvent.compositionEnd(box)
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true })
  fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 })
  await user.click(box)
  await user.keyboard('{Shift>}{Enter}{/Shift}world ')
  expect(box).toHaveValue('  你好\nworld ')
  expect(ws.sent).toHaveLength(2)
  enter()
  enter()
  expect(button('Sending…')).toBeDisabled()
  expect(ws.sent).toHaveLength(3)
  const first = ws.call('chat.send')
  expect(first.params?.text).toBe('你好\nworld')
  await act(async () => ws.fail('chat.send', { message: 'busy' }))
  expect(screen.getByRole('alert')).toHaveTextContent('busy')
  expect(box).toHaveValue('  你好\nworld ')
  expect(screen.queryByRole('article')).toBeNull()
  click('Retry')
  expect(ws.call('chat.send').params).toEqual(first.params)
  await act(async () => {
    ws.receive({ method: 'chat', params: { sessionKey: 'main', message: { role: 'user', text: '你好\nworld' } } })
    ws.reply('chat.send', { runId: 'run' })
  })
  expect(box).toHaveValue('')
  expect(screen.getAllByRole('article')).toHaveLength(1)
  expect(button('Abort')).toBeEnabled()
  await act(async () => {
    for (const delta of ['hel', 'lo']) ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', runId: 'run', delta } })
    ws.receive({ method: 'chat.final', params: { sessionKey: 'main', runId: 'run', message: { content: [{ text: 'hello!' }] } } })
  })
  expect(screen.getAllByRole('article')).toHaveLength(2)
  expect(screen.getByText('hello!')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Abort' })).toBeNull()
  click('Disconnect')
  expect(screen.queryByRole('article')).toBeNull()
})

it('preserves a repeated prompt and a live final that arrive during an older history request', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'again')
  enter()
  await act(async () => ws.reply('chat.send', { runId: 'current' }))
  act(() => ws.receive({ method: 'chat.final', params: { sessionKey: 'main', id: 'answer', text: 'complete' } }))
  await act(async () => ws.reply('chat.history', { messages: [
    { role: 'user', text: 'again' }, { id: 'answer', text: 'comp' },
  ] }))
  expect(screen.getAllByText('again')).toHaveLength(2)
  expect(screen.getByText('complete')).toBeVisible()
  click('Load History')
  await act(async () => ws.reply('chat.history', { messages: [
    { role: 'user', text: 'again' }, { id: 'answer', text: 'edited' }, { role: 'user', text: 'again' },
  ] }))
  expect(screen.getAllByRole('article')).toHaveLength(3)
  expect(screen.getByText('edited')).toBeVisible()
})

it('matches a nested idempotency key when the user echo follows acknowledgement', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'hello')
  enter()
  const id = ws.call('chat.send').params?.clientId
  await act(async () => ws.reply('chat.send', { runId: 'r' }))
  act(() => ws.receive({ method: 'chat', params: {
    sessionKey: 'main', message: { role: 'user', id: 'server', idempotencyKey: id, text: 'hello' },
  } }))
  expect(screen.getAllByRole('article')).toHaveLength(1)
})

it('does not roll back a confirmed echo when a retry fails', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'hello')
  enter()
  const clientId = ws.call('chat.send').params?.clientId
  await act(async () => {
    ws.receive({ method: 'chat', params: { sessionKey: 'main', role: 'user', clientId, text: 'hello' } })
    ws.fail('chat.send', 'busy')
  })
  expect(screen.getByRole('article')).toHaveTextContent('hello')
  click('Retry')
  await act(async () => ws.fail('chat.send', 'busy'))
  expect(screen.getByRole('article')).toHaveTextContent('hello')
  expect(field('Message')).toHaveValue('hello')
})

it('aborts pending sends, leaves the draft and reports abort or stream errors', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'draft')
  click('Send')
  click('Abort')
  expect(ws.call('chat.abort').params).toEqual({ sessionKey: 'main' })
  await act(async () => ws.fail('chat.abort', 'not supported'))
  expect(screen.getByRole('alert')).toHaveTextContent('not supported')
  expect(field('Message')).toHaveValue('draft')
  expect(screen.queryByRole('article')).toBeNull()
  act(() => ws.receive({ method: 'chat.error', params: { sessionKey: 'main' } }))
  expect(screen.getByRole('alert')).toHaveTextContent('could not finish')
})

it('aborts the acknowledged run after chunks without run IDs', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'question')
  enter()
  await act(async () => ws.reply('chat.send', { runId: 'run-42' }))
  act(() => ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta: 'first' } }))
  click('Abort')
  expect(ws.call('chat.abort').params).toEqual({ sessionKey: 'main', runId: 'run-42' })
  await act(async () => ws.reply('chat.abort', {}))
  act(() => ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta: 'second' } }))
  expect(screen.getAllByRole('article')).toHaveLength(3)
})

it('separates new replies from aborted chunks even before the abort RPC returns', async () => {
  render(<App />)
  const ws = await connect()
  const chunk = (delta: string) => ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta } })
  fill('Message', 'first')
  enter()
  await act(async () => ws.reply('chat.send', { runId: 'first' }))
  act(() => chunk('partial'))
  click('Abort')
  fill('Message', 'second')
  enter()
  await act(async () => ws.reply('chat.send', { runId: 'second' }))
  act(() => chunk('new'))
  await act(async () => ws.reply('chat.abort', {}))
  act(() => chunk(' reply'))
  expect(screen.getAllByRole('article').map(a => a.textContent)).toEqual([
    'userfirst', 'assistantpartial', 'usersecond', 'assistantnew reply',
  ])
  click('Abort')
  expect(ws.call('chat.abort').params?.runId).toBe('second')
})

it('ignores an old abort error after leaving and returning to the same session', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'draft')
  enter()
  click('Abort')
  for (const key of ['other', 'main']) {
    fill('Session key', key)
    click('Open')
  }
  await act(async () => ws.fail('chat.abort', 'obsolete'))
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps Abort through untagged chunks, nested run IDs and unrelated terminal frames', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'question')
  enter()
  await act(async () => ws.reply('chat.send', { runId: 'run-42' }))
  act(() => ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta: 'first' } }))
  expect(button('Abort')).toBeEnabled()
  act(() => {
    ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', message: { runId: 'nested', delta: ' part' } } })
    ws.receive({ method: 'chat', params: { sessionKey: 'main', state: 'delta', delta: '!' } })
    ws.receive({ method: 'chat.final', params: { sessionKey: 'main', runId: 'older' } })
  })
  expect(screen.getByText('first part!')).toBeVisible()
  click('Abort')
  expect(ws.call('chat.abort').params).toEqual({ sessionKey: 'main', runId: 'nested' })
  await act(async () => ws.reply('chat.abort', {}))
  expect(screen.queryByRole('button', { name: 'Abort' })).toBeNull()
})

it('keeps Abort on the remaining stream when another reply finishes by message ID', async () => {
  render(<App />)
  const ws = await connect()
  act(() => {
    for (const id of ['one', 'two']) ws.receive({
      method: 'chat.delta', params: { sessionKey: 'main', runId: 'run-' + id, id, delta: id },
    })
    ws.receive({ method: 'chat.final', params: { sessionKey: 'main', id: 'one', text: 'done' } })
  })
  click('Abort')
  expect(ws.call('chat.abort').params).toEqual({ sessionKey: 'main', runId: 'run-two' })
})

it.each(['final', 'aborted', 'error'])('separates anonymous turns after an empty %s event', async state => {
  render(<App />)
  const ws = await connect()
  act(() => {
    ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta: 'turn 1' } })
    ws.receive({ method: 'chat.' + state, params: { sessionKey: 'main' } })
    ws.receive({ method: 'chat', params: { sessionKey: 'main', role: 'user', text: 'next' } })
    ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta: 'turn 2' } })
    ws.receive({ method: 'chat.final', params: { sessionKey: 'main', delta: '', message: { id: 'srv', text: 'turn 2!' } } })
    ws.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta: 'turn 3' } })
  })
  expect(screen.getAllByRole('article').map(a => a.textContent)).toEqual([
    'assistantturn 1', 'usernext', 'assistantturn 2!', 'assistantturn 3',
  ])
})

it('does not revive a finished run or reuse a confirmed prompt for an unrelated broadcast', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'yes')
  enter()
  await act(async () => {
    ws.receive({ method: 'chat', params: { sessionKey: 'main', state: 'final', message: { runId: 'done', text: 'ok' } } })
    ws.reply('chat.send', { runId: 'done' })
  })
  expect(screen.queryByRole('button', { name: 'Abort' })).toBeNull()
  act(() => ws.receive({ method: 'chat', params: { sessionKey: 'main', role: 'user', text: 'yes' } }))
  expect(screen.getAllByText('yes')).toHaveLength(2)
})

it('remembers a completed run across unrelated terminal events before acknowledgement', async () => {
  render(<App />)
  const ws = await connect()
  fill('Message', 'test')
  enter()
  await act(async () => {
    for (const runId of ['mine', 'other']) {
      ws.receive({ method: 'chat.final', params: { sessionKey: 'main', runId } })
    }
    ws.reply('chat.send', { runId: 'mine' })
  })
  expect(screen.queryByRole('button', { name: 'Abort' })).toBeNull()
})

it('keeps long plain text in one node between links, preserving spacing and punctuation', () => {
  const plain = 'one two\tthree\n'.repeat(400)
  const { container, rerender } = render(<MessageText text={plain} />)
  const body = container.firstElementChild!
  expect(body.childNodes).toHaveLength(1)
  const text = 'https://example.test,\n' + plain + 'inline:https://example.test\t mailto:a@b.test!'
  rerender(<MessageText text={text} />)
  expect(body.textContent).toBe(text)
  expect([...body.querySelectorAll('a')].map(a => a.textContent)).toEqual(['https://example.test', 'mailto:a@b.test'])
  expect(body.childNodes).toHaveLength(4)
})

it('renders maximum-length punctuation runs promptly and preserves trailing punctuation outside links', () => {
  const plain = '.'.repeat(65535) + 'a'
  const link = 'https://example.test/' + '.'.repeat(65514) + 'a'
  const suffix = '.,;!?)]'.repeat(9000)
  const start = performance.now()
  const { container, rerender } = render(<MessageText text={plain} />)
  expect(container.textContent).toBe(plain)
  rerender(<MessageText text={link} />)
  expect(container.querySelector('a')?.textContent).toBe(link)
  rerender(<MessageText text={'https://example.test/' + suffix} />)
  expect(performance.now() - start).toBeLessThan(1000)
  expect(container.querySelector('a')?.textContent).toBe('https://example.test/')
  expect(container.textContent).toBe('https://example.test/' + suffix)
})

it('uses plain text and allowed link protocols even for untrusted message roles and markup', async () => {
  render(<App />)
  const ws = await connect()
  await act(async () => ws.reply('chat.history', { messages: [{
    role: 'user error panel',
    text: '<img src=x> javascript:bad data:html vbscript:bad https://example.test/a, mailto:a@b.test',
  }] }))
  const article = screen.getByRole('article')
  expect(article).toHaveClass('msg system', { exact: true })
  expect(article).toHaveTextContent('<img src=x>')
  expect(article.querySelector('img')).toBeNull()
  const links = within(article).getAllByRole('link')
  expect(links.map(link => link.getAttribute('href'))).toEqual(['https://example.test/a', 'mailto:a@b.test'])
  expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer')
})

it('logs only when enabled, masks secrets and limits notifications to the last 200', async () => {
  render(<App />)
  fill('Token (optional)', 'private')
  click('Connect')
  const ws = FakeSocket.last
  await act(async () => {
    ws.open()
    ws.reply('connect', {})
  })
  act(() => ws.receive({ method: 'chat', params: { text: 'disabled' } }))
  fireEvent.click(field('Enable log'))
  const log = field('Notifications')
  expect(log).toBeEmptyDOMElement()
  act(() => {
    for (let i = 0; i < 205; i++) ws.receive({ method: 'chat', params: {
      i, token: 'sensitive', nested: { cookie: 'sensitive' }, text: 'private Bearer sensitive',
    } })
  })
  expect(log.textContent?.split('\n')).toHaveLength(200)
  expect(log).not.toHaveTextContent(/private|sensitive|"i":4,/)
  expect(log).toHaveTextContent('"i":204')
  click('Clear')
  expect(log).toBeEmptyDOMElement()
})

it('reconnects and reloads while keeping a failed draft and ignoring a late close', async () => {
  vi.useFakeTimers()
  render(<App />)
  const ws = await connect()
  fill('Message', 'draft')
  enter()
  const close = ws.onclose
  await act(async () => ws.close())
  expect(screen.getByRole('status')).toHaveTextContent('Reconnecting')
  await act(async () => {
    vi.advanceTimersByTime(1300)
    FakeSocket.last.open()
    close?.()
  })
  expect(FakeSocket.last.sent.map(c => c.method)).toEqual(['sessions.list', 'chat.history'])
  expect(button('Retry')).toBeEnabled()
  expect(field('Message')).toHaveValue('draft')
  click('Disconnect')
  expect(field('Message')).toHaveValue('')
})

it('does not append fresh anonymous replies to a stream interrupted by reconnect', async () => {
  vi.useFakeTimers()
  render(<App />)
  const ws = await connect()
  const chunk = (delta: string) => FakeSocket.last.receive({ method: 'chat.delta', params: { sessionKey: 'main', delta } })
  act(() => chunk('interrupted'))
  await act(async () => ws.close())
  await act(async () => {
    vi.advanceTimersByTime(1100)
    FakeSocket.last.open()
    FakeSocket.last.reply('chat.history', { messages: [] })
  })
  act(() => chunk('new'))
  expect(screen.getAllByRole('article').map(a => a.textContent)).toEqual(['assistantinterrupted', 'assistantnew'])
})

it('recovers from a render failure without displaying exception details', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  let crash = true
  function Child() {
    if (crash) throw Error('sensitive')
    return <p>Recovered</p>
  }
  render(<ErrorBoundary><Child /></ErrorBoundary>)
  expect(screen.getByRole('alert')).not.toHaveTextContent('sensitive')
  crash = false
  click('Restart chat')
  expect(screen.getByText('Recovered')).toBeVisible()
  expect(error).toHaveBeenCalled()
})
