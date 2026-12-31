export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function nonempty(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

let sequence = 0

// Correlation IDs only. LAN origins may lack the secure-context UUID API.
export function generateId(): string {
  return globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${++sequence}-${Math.random().toString(36).slice(2)}`
}
