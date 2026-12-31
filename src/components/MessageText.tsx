import { memo } from 'react'
import type { ReactNode } from 'react'
import { safeLink } from '../utils/url'

export const MessageText = memo(function MessageText({ text }: { text: string }) {
  const parts: ReactNode[] = []
  let cursor = 0
  // Split only at valid links. A long reply otherwise creates a DOM node per word and space.
  for (const match of text.matchAll(/(?:^|\s)(?:https?:|mailto:)\S*/gi)) {
    const word = match[0].trimStart()
    let end = word.length
    while (end > 0 && '.,;!?)]'.includes(word[end - 1]!)) end--
    const target = word.slice(0, end)
    const href = safeLink(target)
    if (!href) continue
    const start = match.index + match[0].length - word.length
    parts.push(text.slice(cursor, start), <a key={start} href={href} target="_blank" rel="noopener noreferrer">{target}</a>)
    cursor = start + end
  }
  return <div className="text">{parts}{text.slice(cursor)}</div>
})
