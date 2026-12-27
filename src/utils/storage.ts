import { validateGatewayUrl } from './url'
import { isRecord, nonempty } from './values'

export type Preset = { id: string; name: string; gatewayUrl: string }
const PRESETS = 'clawdbot.webchat.presets'
const PINS = 'clawdbot.webchat.pins'

function read(key: string): unknown[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (Array.isArray(items)) return items
  } catch {
    // Storage may be disabled or contain invalid JSON.
  }
  return []
}

function write(key: string, items: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items))
    return true
  } catch {
    return false
  }
}

function cleanPresets(items: unknown[]) {
  const presets = new Map<string, Preset>()
  for (const item of items) {
    if (!isRecord(item)) continue
    const id = nonempty(item.id)
    const name = nonempty(item.name)
    if (!id || !name || typeof item.gatewayUrl !== 'string') continue
    try {
      const gatewayUrl = validateGatewayUrl(item.gatewayUrl, '')
      presets.set(id, { id, name, gatewayUrl })
    } catch {
      // Discard legacy URLs that may contain credentials.
    }
  }
  return [...presets.values()]
}

export const loadPresets = () => cleanPresets(read(PRESETS))
export const savePresets = (items: Preset[]) => write(PRESETS, cleanPresets(items))

// Run once at startup, outside React render. Remove obsolete credentials even
// when a quota error prevents rewriting the smaller, sanitized collection.
export function migratePresets() {
  try {
    const raw = localStorage.getItem(PRESETS)
    if (raw === null) return
    const clean = loadPresets()
    if (raw !== JSON.stringify(clean) && !savePresets(clean)) localStorage.removeItem(PRESETS)
  } catch {
    // Browser has blocked storage access.
  }
}

function cleanPins(items: unknown[]) {
  return [...new Set(items.map(nonempty).filter((key): key is string => !!key))]
}
export const loadPins = () => cleanPins(read(PINS))
export const savePins = (items: string[]) => write(PINS, cleanPins(items))
