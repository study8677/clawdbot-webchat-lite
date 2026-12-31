import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

it('scrubs legacy credentials at startup and mounts the application', async () => {
  const key = 'clawdbot.webchat.presets'
  localStorage.setItem(key, '[{"id":"a","name":"a","gatewayUrl":"ws://example","token":"old"}]')
  document.body.innerHTML = '<div id="root"></div>'
  const root = createRoot(document.getElementById('root')!)
  vi.doMock('react-dom/client', () => ({ createRoot: () => root }))
  await act(async () => { await import('../src/main') })
  expect(document.querySelector('h1')).toHaveTextContent('Clawdbot WebChat Lite')
  expect(localStorage.getItem(key)).not.toContain('old')
  act(() => root.unmount())
})
