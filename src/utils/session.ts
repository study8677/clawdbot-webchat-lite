import { isRecord, nonempty } from './values'

export type Session = { key: string; label?: string }

export function parseSessions(value: unknown): Session[] {
  if (!isRecord(value) || !Array.isArray(value.sessions)) throw new Error('Invalid sessions response')
  const sessions = new Map<string, Session>()
  for (const item of value.sessions) {
    if (!isRecord(item)) continue
    const key = nonempty(item.key)
    if (key) sessions.set(key, { key, label: nonempty(item.label) })
  }
  if (value.sessions.length && !sessions.size) throw new Error('Invalid sessions response')
  return [...sessions.values()]
}

export function visibleSessions(sessions: Session[], pins: Set<string>, filter: string) {
  const q = filter.trim().toLowerCase()
  return sessions.filter(s => s.key.toLowerCase().includes(q) || s.label?.toLowerCase().includes(q))
    .sort((a, b) => Number(pins.has(b.key)) - Number(pins.has(a.key)))
}
