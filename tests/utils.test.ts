import { expect, it, vi } from 'vitest'
import {
  appendMessage, applyEvent, finishStream, mergeHistory, normalizeEvent, normalizeMessage, normalizeRole, parseHistory,
} from '../src/utils/message'
import type { Message } from '../src/utils/message'
import { redactText, formatLog } from '../src/utils/redact'
import { parseSessions, visibleSessions } from '../src/utils/session'
import { loadPins, loadPresets, migratePresets, savePins, savePresets } from '../src/utils/storage'
import { insecureRemote, safeLink, validateGatewayUrl } from '../src/utils/url'

it.each(['abc', 'https://example.org', 'javascript:alert(1)', 'file:///foo', 'ws:/example', 'ws:///host',
  'wss://user:pass@host', 'ws://@example', 'ws://[bad', 'ws://a:0', 'ws://a:99999', 'ws://a b', 'ws://x:/',
  'ws://host/?token=abc', 'ws://host#token', 'ws://host/\\x', 'ws://host/%xx'])('rejects %s', input => {
  expect(() => validateGatewayUrl(input)).toThrow()
})

it('canonicalizes URLs, blocks mixed content and warns on cleartext remote sockets', () => {
  expect(validateGatewayUrl(' WSS://EXAMPLE.TEST/ws ')).toBe('wss://example.test/ws')
  expect(validateGatewayUrl('ws://[::1]:8888')).toBe('ws://[::1]:8888/')
  expect(() => validateGatewayUrl('ws://localhost', 'https:')).toThrow('HTTPS')
  expect(insecureRemote('ws://127.0.0.1')).toBe(false)
  expect(insecureRemote('ws://192.168.2.5')).toBe(true)
  expect(insecureRemote('wss://example')).toBe(false)
  expect(insecureRemote('x')).toBe(false)
})

it('linkifies only complete safe URLs', () => {
  for (const bad of ['javascript:x', 'data:text/html,x', 'vbscript:x', '//a', 'https://a@b',
    'https://[', 'http://a\nb', 'file:///x', 'mailto:']) expect(safeLink(bad)).toBeUndefined()
  for (const good of ['https://a/x', 'http://b/', 'mailto:dev@example.com']) expect(safeLink(good)).toBe(good)
})

const presets = 'clawdbot.webchat.presets'
const pins = 'clawdbot.webchat.pins'
const preset = { id: '1', name: 'home', gatewayUrl: 'ws://localhost/ws' }

it('migrates legacy presets without re-saving credentials and validates pins', () => {
  migratePresets()
  const old = { ...preset, password: 'unsafe', token: 'unsafe' }
  localStorage.setItem(presets, JSON.stringify([null, {}, old, old, { ...old, gatewayUrl: 'ws://x?token=unsafe' }]))
  migratePresets()
  expect(loadPresets()).toEqual([preset])
  expect(localStorage.getItem(presets)).toEqual(JSON.stringify([preset]))
  expect(savePresets([old])).toBe(true)
  expect(localStorage.getItem(presets)).not.toContain('unsafe')
  localStorage.setItem(pins, JSON.stringify([' a ', null, 3, {}, 'a', '']))
  expect(loadPins()).toEqual(['a'])
  expect(savePins([' b', '   '])).toBe(true)
  expect(loadPins()).toEqual(['b'])
})

it.each(['null', '{}', '[null]', '{'])('handles corrupted storage %s', raw => {
  localStorage.setItem(presets, raw)
  localStorage.setItem(pins, raw)
  expect(loadPresets()).toEqual([])
  expect(loadPins()).toEqual([])
})

it('survives denied access or quota and removes legacy secrets when rewrites fail', () => {
  localStorage.setItem(presets, '[{"token":"old"}]')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('QuotaExceededError') })
  migratePresets()
  expect(localStorage.getItem(presets)).toBeNull()
  expect(savePins(['a'])).toBe(false)
  const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error() })
  expect(loadPresets()).toEqual([])
  expect(() => migratePresets()).not.toThrow()
  get.mockRestore()
})

it('redacts recursively, handles cycles, bounds depth, breadth and character count', () => {
  const data: Record<string, unknown> = {
    items: [{ accessToken: 'hidden', authorization: 'hidden', API_KEY: 'hidden',
      password: 'hidden', clientSecret: 'hidden', cookie: 'hidden' }],
    count: 1n, raw: 'Bearer hidden eyJabc.hidden.sig ?token=hidden password=hidden',
    url: 'wss://example/path?x=hidden#hidden', extra: 'https://example#hidden', basic: 'ws://user:hidden@host',
    other: 'literal', value: null,
  }
  data.loop = data
  const text = formatLog(data, 'literal')
  expect(text).not.toMatch(/hidden|literal/)
  expect(text).toContain('[circular]')
  expect(text).toContain('"count":"1"')
  expect(redactText('x'.repeat(20000))).toBe('[truncated]')
  expect(formatLog(Array(500).fill(1))).toContain('[truncated]')
  expect(formatLog({ a: 'x'.repeat(6000) }).length).toBeLessThanOrEqual(4096)
  expect(formatLog([[[[[[[[[1]]]]]]]]])).toContain('[truncated]')
  expect(formatLog(undefined)).toBe('')
  expect(formatLog({ get bad() { throw Error() } })).toBe('[unavailable]')
})

it.each(['Bearer', 'Basic', 'Token', 'aPiKeY', 'Digest'])('masks %s credentials in headers and free text', scheme => {
  const auth = scheme + ' dXNlcjpwYXNz=='
  for (const input of [auth, 'Authorization: ' + auth, '{"authorization":"' + auth + '"}']) {
    expect(redactText(input)).not.toContain('dXNlcjpwYXNz')
    expect(formatLog({ reason: input })).toContain('[REDACTED]')
  }
})

it('masks every Digest parameter and inline variants of structured secret keys', () => {
  expect(redactText('private_key=hidden and private', 'private')).not.toMatch(/hidden|private/)
  expect(redactText('token=hidden', 'token')).not.toMatch(/hidden|token/)
  const digest = 'Authorization: Digest username="hidden", realm="hidden", response="hidden"\nnext line'
  expect(redactText(digest)).not.toContain('hidden')
  expect(redactText(digest)).toContain('next line')
  for (const key of ['passwd', 'passphrase', 'credential', 'private_key', 'private-key', 'private key',
    'session_id', 'sessionId', 'API Key', 'token', 'password', 'cookie', 'secret']) {
    expect(redactText(key + '=hidden')).toBe(key + '=[REDACTED]')
    expect(redactText('"' + key + '" : "a hidden value"')).not.toContain('hidden')
  }
})

it('masks complete Cookie and Set-Cookie headers while preserving the next line', () => {
  const headers = 'Cookie: a=1; b=mysecret\r\nSet-Cookie: id=hidden; Path=/; HttpOnly\nnext line'
  expect(redactText(headers)).toBe('Cookie: [REDACTED]\r\nSet-Cookie: [REDACTED]\nnext line')
})

it('masks unterminated quoted credentials through the end of the line', () => {
  expect(redactText('Bearer "mysecret')).toBe('Bearer [REDACTED]')
  expect(redactText("Basic 'mysecret")).toBe('Basic [REDACTED]')
  expect(redactText('Bearer "a hidden value\nnext line')).toBe('Bearer [REDACTED]\nnext line')
})

it('scans long hyphenated strings promptly while masking hyphenated JWTs', () => {
  const input = 'a-'.repeat(4096)
  const start = performance.now()
  for (let i = 0; i < 8; i++) expect(redactText(input)).toBe(input)
  expect(performance.now() - start).toBeLessThan(250)
  expect(redactText('jwt: abcd-efg.hi-j.kl-m')).toBe('jwt: [REDACTED]')
})

it('preserves separators before consecutive redacted values', () => {
  expect(redactText('eyJabc.de.fg,abcdefgh.ij.kl\n(eyJxyz.mn.op)'))
    .toBe('[REDACTED],[REDACTED]\n([REDACTED])')
})

it('scans repeated URL prefixes once and strips credentials, queries and fragments', () => {
  const prefixes = 'http://a'.repeat(1024)
  expect(redactText(prefixes)).toBe(prefixes)
  expect(redactText('wss://me:pw@host/path#private https://host?private#more'))
    .toBe('wss://[REDACTED]@host/path[REDACTED] https://host[REDACTED]')
})

it('validates session rows, deduplicates keys, trims search and sorts pins stably', () => {
  expect(() => parseSessions({})).toThrow()
  const sessions = parseSessions({ sessions: [null, {}, { key: 'A' }, { key: 'A', label: 'DEV' },
    { key: 'dev B' }, { key: 'dev C' }, { key: 'D' }] })
  expect(sessions).toHaveLength(4)
  expect(visibleSessions(sessions, new Set(['dev C']), ' DeV ').map(s => s.key)).toEqual(['dev C', 'A', 'dev B'])
})

it('keeps internal search spaces and restores all sessions in pinned order for a blank query', () => {
  const sessions = [{ key: 'main' }, { key: 'a', label: 'Weekly Notes' }, { key: 'b', label: 'Weekly  Notes' }]
  const pins = new Set(['b'])
  expect(visibleSessions(sessions, pins, ' Weekly NOTES ')).toEqual([sessions[1]])
  expect(visibleSessions(sessions, pins, '  \t ')).toEqual([sessions[2], sessions[0], sessions[1]])
})

it('normalizes content and role, ignores invalids, respects distinct role IDs', () => {
  expect(normalizeRole('system user')).toBe('system')
  expect(normalizeRole('tool')).toBe('tool')
  expect(normalizeMessage(null, '1')).toBeUndefined()
  expect(normalizeMessage({ message: 'hi' }, '2')?.text).toBe('hi')
  expect(() => parseHistory({})).toThrow()
  const history = parseHistory({ messages: [null, {}, { role: 'user', text: 'test', id: '1' },
    { role: 'assistant', id: '1', content: [null, {}, { text: 'he' }, { text: 'llo' }] }] })
  expect(history.map(m => m.text)).toEqual(['test', 'hello'])
})

it('assembles deltas and replaces cumulative snapshots and final responses', () => {
  let items: Message[] = []
  function receive(data: unknown, method = 'chat') {
    items = appendMessage(items, normalizeMessage(data, 'key-' + items.length, method)!)
  }
  receive({ runId: 'a', delta: 'Hel' })
  receive({ runId: 'a', delta: { text: 'lo' } })
  expect(items[0]).toMatchObject({ text: 'Hello', key: 'key-0' })
  receive({ runId: 'a', state: 'delta', message: { id: 's', content: 'Hello!' } })
  receive({ runId: 'a', state: 'final', message: { id: 's', text: 'Hello!!' } })
  receive({ text: 'A' }, 'chat.delta')
  receive({ text: 'B' }, 'chat.delta')
  expect(items.map(m => m.text)).toEqual(['Hello!!', 'AB'])
  expect(mergeHistory(parseHistory({ messages: [{ id: 's', text: 'Hello!!' }] }), items)).toHaveLength(2)
})

it('matches optimistic echoes once and merges interleaved history without losing a stream', () => {
  const local: Message = { role: 'user', text: 'again', key: 'local', optimistic: true, live: true }
  const echo = normalizeMessage({ role: 'user', text: 'again', id: 'server' }, 'new', 'chat')!
  const merged = appendMessage([local], echo)
  expect(merged).toHaveLength(1)
  expect(merged[0]).toMatchObject({ key: 'local', id: 'server' })
  expect(appendMessage(merged, { ...echo, id: 'different' })).toHaveLength(2)
  const history = parseHistory({ messages: [{ role: 'user', text: 'again' }, { id: 'a', text: 'sta' }] })
  const stream = normalizeMessage({ id: 'a', delta: 'start' }, 'stream', 'chat')!
  const after = mergeHistory(history, [local, stream])
  expect(after.map(item => item.text)).toEqual(['again', 'start'])
  expect(after[0]?.key).toBe('local')
  const repeated = mergeHistory(history, [...history, local])
  expect(repeated.map(m => m.text)).toEqual(['again', 'sta', 'again'])
})

it('keeps existing keys stable when a history page shifts during a stream', () => {
  const before = parseHistory({ messages: [{ id: 'a', text: 'one' }, { id: 'b', text: 'two' }] }, 1)
  const current = appendMessage(before, normalizeMessage({ id: 'b', delta: '!' }, 'event', 'chat')!)
  const next = parseHistory({ messages: [{ text: 'prior' }, { id: 'a', text: 'one' }] }, 2)
  const after = mergeHistory(next, current)
  expect(after.map(m => m.text)).toEqual(['prior', 'one', 'two!'])
  expect(after.slice(1).map(m => m.key)).toEqual(before.map(m => m.key))
  expect(new Set(after.map(m => m.key)).size).toBe(3)
})

it('reserves identified matches before falling back to text and keeps distinct runs separate', () => {
  const live = [
    { text: 'yes' }, { id: 'a', text: 'yes' }, { runId: 'new', text: 'done' },
  ].map((message, i) => normalizeMessage(message, 'live-' + i, 'chat')!)
  const history = parseHistory({ messages: [{ id: 'a', text: 'yes' }, { runId: 'old', text: 'done' }] })
  expect(mergeHistory(history, live).map(m => m.key)).toEqual([
    'live-1', 'history-0-1', 'live-0', 'live-2',
  ])
})

it('falls through empty strings, blocks and deltas while preserving whitespace chunks', () => {
  for (const input of [
    { text: '', content: [{ text: 'hello' }] },
    { state: 'final', delta: '', message: { text: 'hello' } },
    { delta: { text: '' }, text: [], content: 'hello' },
    { delta: [{ text: '' }], text: { text: 'hello' } },
  ]) expect(normalizeMessage(input, 'k')).toMatchObject({ text: 'hello', delta: false, streaming: false })
  for (const delta of [' ', '\n']) {
    expect(normalizeMessage({ delta, text: 'fallback' }, 'k')).toMatchObject({ text: delta, delta: true })
  }
  expect(normalizeMessage({ message: { delta: '' }, delta: 'chunk' }, 'k')?.text).toBe('chunk')
})

it('keeps distinct server and client IDs within a run in history and live chat', () => {
  const messages = [
    { runId: 'r', id: 'a', text: 'first' },
    { runId: 'r', role: 'tool', text: 'tool result' },
    { runId: 'r', id: 'b', text: 'second' },
    { runId: 'r', role: 'user', clientId: '1', text: 'yes' },
    { runId: 'r', role: 'user', clientId: '2', text: 'yes' },
  ]
  const history = parseHistory({ messages })
  expect(history.map(item => item.text)).toEqual(messages.map(item => item.text))
  const update = normalizeMessage({ ...messages[2], delta: '!' }, 'update', 'chat.delta')!
  expect(appendMessage(history, update).map(item => item.text)).toEqual(['first', 'tool result', 'second!', 'yes', 'yes'])
  const final = normalizeMessage({ runId: 'r', text: 'complete' }, 'final', 'chat.final')!
  expect(appendMessage(history, final)[2]).toMatchObject({ id: 'b', text: 'complete' })
})

it('closes only the matching stream and promotes a previously anonymous reply', () => {
  const streams = ['a', 'b'].map(runId => normalizeMessage({ runId, delta: runId }, runId, 'chat.delta')!)
  expect(finishStream(streams, 'a').map(m => m.streaming)).toEqual([false, true])
  expect(finishStream(streams, 'c').map(m => m.streaming)).toEqual([true, true])
  const anonymous = normalizeMessage({ delta: 'first' }, 'stable', 'chat.delta')!
  expect(finishStream([anonymous], 'new')[0]?.streaming).toBe(false)
  const final = normalizeMessage({ id: 'server', runId: 'new', text: 'final' }, 'changed', 'chat.final')!
  expect(appendMessage([anonymous], final)).toEqual([{ ...final, key: 'stable' }])
})

it('closes an anonymous assistant stream when chat.error carries a system message', () => {
  const open = applyEvent([], normalizeEvent({ delta: 'partial' }, 'first', 'chat.delta'))
  const error = normalizeEvent({ role: 'system', text: 'Rate limited' }, 'error', 'chat.error')
  const closed = applyEvent(open, error)
  expect(closed[0]).toMatchObject({ role: 'assistant', streaming: false })
  expect(closed[1]).toMatchObject({ role: 'system', text: 'Rate limited' })
  const next = applyEvent(closed, normalizeEvent({ delta: 'new reply' }, 'second', 'chat.delta'))
  expect(next.map(item => item.text)).toEqual(['partial', 'Rate limited', 'new reply'])
})

it('finishes only the identified reply when a final message omits its run ID', () => {
  const streams = ['a', 'b'].map(id => normalizeMessage({ id, runId: 'run-' + id, delta: id }, id, 'chat.delta')!)
  const final = normalizeEvent({ id: 'a', text: 'complete' }, 'final', 'chat.final')
  expect(applyEvent(streams, final).map(m => [m.text, m.streaming])).toEqual([
    ['complete', false], ['b', true],
  ])
  const untagged = normalizeEvent({ text: 'last' }, 'untagged', 'chat.final')
  expect(applyEvent(streams, untagged).map(m => [m.text, m.streaming])).toEqual([
    ['a', true], ['last', false],
  ])
})

it('closes every stream within a finished run and respects empty history boundaries', () => {
  const history = parseHistory({ messages: [
    { runId: 'r', id: 'a', delta: 'first' },
    { runId: 'r', id: 'b', delta: 'second' },
    { runId: 'r', id: 'b', state: 'final', text: 'complete' },
    { delta: 'third' },
    { state: 'aborted' },
    { delta: 'fourth' },
  ] })
  expect(history.map(m => m.text)).toEqual(['first', 'complete', 'third', 'fourth'])
  expect(history.map(m => m.streaming)).toEqual([false, false, false, true])
})

it('prefers authoritative edits except when a streaming reply extends a shorter snapshot', () => {
  const live = normalizeMessage({ id: 'm', delta: 'draft text' }, 'stable', 'chat.delta')!
  function merge(text: string, item = live) {
    return mergeHistory(parseHistory({ messages: [{ id: 'm', text }] }), [item])[0]
  }
  expect(merge('draft')).toBe(live)
  expect(merge('draft', { ...live, streaming: false })?.text).toBe('draft')
  expect(merge('edited')).toMatchObject({ text: 'edited', key: 'stable', live: false, streaming: false })
  expect(merge('replacement', { ...live, streaming: false })?.text).toBe('replacement')
})

it('keeps an open stream live across matching and then lagging snapshots', () => {
  const live = normalizeMessage({ id: 'm', delta: 'current' }, 'stable', 'chat.delta')!
  const page = parseHistory({ messages: [{ id: 'm', text: 'current' }] })
  const after = mergeHistory(page, [live])
  expect(mergeHistory([], after)[0]).toMatchObject({ key: 'stable', text: 'current', streaming: true })
  const final = { ...live, text: 'cur', streaming: false }
  expect(mergeHistory(page, [final], [live])[0]?.text).toBe('cur')
})

it('matches only the newest identical optimistic send and confirms it in history', () => {
  const pending = ['a', 'b'].map(key => ({
    key, clientId: key, optimistic: true, role: 'user' as const, text: 'yes', live: true,
  }))
  const echo = normalizeMessage({ id: 'server', role: 'user', text: 'yes' }, 'echo', 'chat')!
  const result = appendMessage(pending, echo)
  expect(result[0]).toBe(pending[0])
  expect(result[1]).toMatchObject({ key: 'b', id: 'server' })
  expect(mergeHistory([echo], pending.slice(1))[0]?.optimistic).toBeFalsy()
})

it('bounds history, live messages and individual bodies', () => {
  const history = parseHistory({ messages: Array.from({ length: 550 }, (_, i) => ({ text: String(i) })) })
  const items = appendMessage(history, normalizeMessage({ text: 'x'.repeat(70000) }, 'x')!)
  expect(items).toHaveLength(500)
  expect(items[0]?.text).toBe('51')
  expect(items.at(-1)?.text).toHaveLength(65536)
})
