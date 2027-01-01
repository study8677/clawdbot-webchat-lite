export function validateGatewayUrl(input: string, pageProtocol = location.protocol) {
  const raw = input.trim()
  // Reject ambiguous inputs before URL can repair missing slashes or strip whitespace.
  if (!/^wss?:\/\/[^/@?#]+(?:\/[^?#]*)?$/i.test(raw) ||
      /[\s\\\p{Cc}]|%(?![\da-f]{2})|^wss?:\/\/[^/]*:(?:\/|$)/iu.test(raw)) {
    throw new Error('Use a ws:// or wss:// URL without credentials, query or fragment.')
  }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('Invalid Gateway address.')
  }
  if (!url.hostname || url.username || url.password || url.port === '0') {
    throw new Error('Invalid Gateway host or port.')
  }
  if (pageProtocol === 'https:' && url.protocol !== 'wss:') {
    throw new Error('HTTPS pages require wss://.')
  }
  return url.href
}

export function insecureRemote(input: string) {
  try {
    const url = new URL(input)
    return url.protocol === 'ws:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  } catch {
    return false
  }
}

export function safeLink(text: string) {
  if (!/^(?:https?:\/\/[^/]|mailto:[^?])/i.test(text) || /[\s\\\p{Cc}]/u.test(text)) return
  try {
    const url = new URL(text)
    if (!url.username && !url.password && ['https:', 'http:', 'mailto:'].includes(url.protocol)) {
      return url.href
    }
    return undefined
  } catch {
    return
  }
}
