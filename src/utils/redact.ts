const MASK = '[REDACTED]'
const sensitive = /token|pass(?:word|wd|phrase)|authorization|secret|api[-_ ]?key|cookie|credential|private[-_ ]?key|session[-_ ]?id/i
const assignment = new RegExp(
  `((?:${sensitive.source})["']?\\s*[:=]\\s*)(?:"[^"\\r\\n]*"|'[^'\\r\\n]*'|[^\\s&,]+)`, 'gi',
)
const LIMIT = 4096

export function redactText(text: string, token = '') {
  // Never truncate through a credential before masking it.
  if (text.length > LIMIT * 2) return '[truncated]'
  const masked = text
    // Digest parameters and cookie pairs can span the entire header line.
    .replace(/((?:authorization|(?:set-)?cookie)["']?[ \t]*[:=][ \t]*)[^\r\n]+/gi, '$1' + MASK)
    .replace(/\bDigest[ \t]+[^\r\n]+/gi, 'Digest ' + MASK)
    .replace(/\b(Bearer|Basic|Token|ApiKey)\s+(?![:=])(?:"[^"\r\n]*"?|'[^'\r\n]*'?|[^\s"',;]+)/gi, '$1 ' + MASK)
    // Capture the boundary instead of using lookbehind (unsupported in Safari 16.0).
    .replace(/(^|[^\w-])(?:eyJ[\w-]*|[\w-]{8,})\.[\w-]{2,}\.[\w-]{2,}/g, '$1' + MASK)
    .replace(/(?:https?|wss?):\/\/[^\s"']+/gi, url => {
      const end = url.search(/[?#]/)
      const path = end < 0 ? url : url.slice(0, end) + MASK
      return path.replace(/^([^:]+:\/\/)[^/]*@/, '$1' + MASK + '@')
    })
    .replace(assignment, '$1' + MASK)
  // Masking the literal first could hide a key (e.g. "token" in "token=...")
  // from the assignment matcher while leaving its value in the log.
  return token ? masked.replaceAll(token, MASK) : masked
}

export function redact(value: unknown, token = ''): unknown {
  const seen = new WeakSet<object>()
  let remaining = 256
  function visit(item: unknown, depth: number): unknown {
    if (typeof item === 'string') return redactText(item, token)
    if (typeof item === 'bigint') return String(item)
    if (!item || typeof item !== 'object') return item
    if (seen.has(item)) return '[circular]'
    if (depth >= 8) return '[truncated]'
    seen.add(item)
    const output: Record<string, unknown> = Object.create(null)
    for (const key in item) {
      if (!Object.hasOwn(item, key)) continue
      if (--remaining < 0) {
        output.more = '[truncated]'
        break
      }
      output[redactText(key, token)] = sensitive.test(key) ? MASK :
        visit(Reflect.get(item, key), depth + 1)
    }
    return Array.isArray(item) ? Object.values(output) : output
  }
  return visit(value, 0)
}

export function formatLog(value: unknown, token = '') {
  try {
    const json = JSON.stringify(redact(value, token)) ?? ''
    return json.length > LIMIT ? json.slice(0, LIMIT - 12) + '…[truncated]' : json
  } catch {
    return '[unavailable]'
  }
}
