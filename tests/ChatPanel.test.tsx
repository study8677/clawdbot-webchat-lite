import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ChatPanel } from '../src/components/ChatPanel'
import type { Chat } from '../src/hooks/useChat'

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    connected: true,
    session: 'session-a',
    messages: [
      { key: '1', role: 'user', text: 'First message' },
      { key: '2', role: 'assistant', text: 'Reply message' },
    ],
    draft: '',
    sending: false,
    retry: false,
    canAbort: false,
    error: '',
    edit: vi.fn(),
    send: vi.fn().mockResolvedValue(undefined),
    abort: vi.fn(),
    loadHistory: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as Chat
}

function setScrollMetrics(el: HTMLElement, metrics: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: metrics.scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: metrics.clientHeight })
  el.scrollTop = metrics.scrollTop
}

describe('ChatPanel jump-to-latest', () => {
  it('preserves reading position when scrolled up and shows Jump to latest on new message', async () => {
    const user = userEvent.setup()
    const chat = makeChat()
    const { rerender } = render(<ChatPanel chat={chat} />)

    const log = screen.getByRole('log', { name: 'Messages' })
    setScrollMetrics(log, { scrollHeight: 1000, clientHeight: 400, scrollTop: 120 })
    fireEvent.scroll(log)

    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()

    // New message arrives while user reads older content
    const nextChat = makeChat({
      messages: [
        ...chat.messages,
        { key: '3', role: 'assistant', text: 'New arriving message' },
      ],
    })
    setScrollMetrics(log, { scrollHeight: 1200, clientHeight: 400, scrollTop: 120 })
    rerender(<ChatPanel chat={nextChat} />)

    // Reading position is preserved and button appears
    expect(log.scrollTop).toBe(120)
    const jumpBtn = screen.getByRole('button', { name: 'Jump to latest' })
    expect(jumpBtn).toBeInTheDocument()

    // Activating via keyboard scrolls to bottom, hides button, and restores auto-follow
    jumpBtn.focus()
    await user.keyboard('{Enter}')
    expect(log.scrollTop).toBe(1200)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()

    // Subsequent message auto-follows to bottom without showing button
    const followChat = makeChat({
      messages: [
        ...nextChat.messages,
        { key: '4', role: 'user', text: 'Follow-up' },
      ],
    })
    setScrollMetrics(log, { scrollHeight: 1400, clientHeight: 400, scrollTop: 1200 })
    rerender(<ChatPanel chat={followChat} />)
    expect(log.scrollTop).toBe(1400)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
  })

  it('hides the button when user manually scrolls back to bottom', () => {
    const chat = makeChat()
    const { rerender } = render(<ChatPanel chat={chat} />)

    const log = screen.getByRole('log', { name: 'Messages' })
    setScrollMetrics(log, { scrollHeight: 1000, clientHeight: 400, scrollTop: 200 })
    fireEvent.scroll(log)

    rerender(
      <ChatPanel
        chat={makeChat({
          messages: [...chat.messages, { key: '3', role: 'assistant', text: 'Arrived' }],
        })}
      />,
    )
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument()

    // User scrolls back within 64px of bottom
    setScrollMetrics(log, { scrollHeight: 1000, clientHeight: 400, scrollTop: 580 })
    fireEvent.scroll(log)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
  })

  it('resets pending indicator when switching to another conversation', () => {
    const chat = makeChat()
    const { rerender } = render(<ChatPanel chat={chat} />)

    const log = screen.getByRole('log', { name: 'Messages' })
    setScrollMetrics(log, { scrollHeight: 1000, clientHeight: 400, scrollTop: 100 })
    fireEvent.scroll(log)

    rerender(
      <ChatPanel
        chat={makeChat({
          messages: [...chat.messages, { key: '3', role: 'assistant', text: 'Unread' }],
        })}
      />,
    )
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument()

    // Switch session
    rerender(<ChatPanel chat={makeChat({ session: 'session-b', messages: [] })} />)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
  })

  it('shows Jump to latest on a 500->500 capped append and ignores same-message stream updates', () => {
    const initial = Array.from({ length: 500 }, (_, i) => ({
      key: `msg-${i + 1}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      text: `Message ${i + 1}`,
    })) as Chat['messages']

    const { rerender } = render(<ChatPanel chat={makeChat({ messages: initial })} />)
    const log = screen.getByRole('log', { name: 'Messages' })
    setScrollMetrics(log, { scrollHeight: 5000, clientHeight: 400, scrollTop: 300 })
    fireEvent.scroll(log)

    // Same-message streaming update preserves newest key -> button stays hidden
    const streamed = initial.map((m, i) =>
      i === initial.length - 1 ? { ...m, text: `${m.text} (streaming...)` } : m,
    )
    rerender(<ChatPanel chat={makeChat({ messages: streamed })} />)
    expect(log.scrollTop).toBe(300)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()

    // Appending at the 500-message cap drops msg-1 and keeps length at 500, but changes last key
    const cappedAppend = [
      ...streamed.slice(1),
      { key: 'msg-501', role: 'assistant', text: 'Message 501' },
    ] as Chat['messages']
    expect(cappedAppend).toHaveLength(500)
    rerender(<ChatPanel chat={makeChat({ messages: cappedAppend })} />)
    expect(log.scrollTop).toBe(300)
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument()
  })
})
