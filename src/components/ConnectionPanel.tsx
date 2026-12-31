import { useState } from 'react'
import type { Chat } from '../hooks/useChat'
import { loadPresets, savePresets } from '../utils/storage'
import { insecureRemote, validateGatewayUrl } from '../utils/url'
import { generateId } from '../utils/values'

export function ConnectionPanel({ chat }: { chat: Chat }) {
  const [url, setUrl] = useState('ws://127.0.0.1:18789/ws')
  const [token, setToken] = useState('')
  const [presets, setPresets] = useState(loadPresets)
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [notice, setNotice] = useState('')
  const busy = chat.status !== 'close' && chat.status !== 'error'

  function update(items: typeof presets, id: string) {
    setSelected(id)
    setPresets(items)
    setNotice(savePresets(items) ? '' : 'Storage unavailable. Presets will only last until reload.')
  }

  function save() {
    try {
      const preset = { id: generateId(), name: name.trim(), gatewayUrl: validateGatewayUrl(url) }
      update([preset, ...presets], preset.id)
      setName('')
    } catch (err) {
      setNotice(String(err))
    }
  }

  return <section className="panel gateway">
    <h2>Gateway</h2>
    <fieldset disabled={busy}>
      <label htmlFor="preset">Preset</label>
      <div className="row">
        <select id="preset" value={selected} onChange={event => {
          const id = event.target.value
          setSelected(id)
          setUrl(presets.find(p => p.id === id)?.gatewayUrl ?? '')
          setToken('')
        }}>
          <option value="">Select preset</option>
          {presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <button type="button" disabled={!selected}
          onClick={() => update(presets.filter(p => p.id !== selected), '')}>Remove</button>
      </div>
      <label htmlFor="url">Gateway WS URL</label>
      <input id="url" value={url} autoComplete="off" spellCheck={false} onChange={event => {
        setSelected('')
        setUrl(event.target.value)
      }} />
      {insecureRemote(url) && <small role="alert">Unencrypted connection. Use wss:// for remote gateways.</small>}
      <label htmlFor="token">Token (optional)</label>
      <input id="token" type="password" autoComplete="off" aria-describedby="privacy"
        value={token} onChange={event => setToken(event.target.value)} />
      <small id="privacy">In memory only. Disconnect clears the token and chat.</small>
      <label htmlFor="name">Preset name</label>
      <div className="row">
        <input id="name" value={name} onChange={event => setName(event.target.value)} />
        <button type="button" disabled={!name.trim()} onClick={save}>Save preset</button>
      </div>
      {notice && <small role="alert">{notice}</small>}
    </fieldset>
    {!busy && chat.error && <div role="alert">{chat.error}</div>}
    {busy ? <button type="button" onClick={chat.disconnect}>
      {chat.connected ? 'Disconnect' : 'Cancel connection'}
    </button> : <button className="primary" type="button" onClick={() => {
      setNotice('')
      if (chat.connect(url, token)) setToken('')
    }}>Connect</button>}
  </section>
}
