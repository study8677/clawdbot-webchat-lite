import { memo } from 'react'
import { safeLink } from '../utils/url'

export const MessageText = memo(function MessageText({ text }: { text: string }) {
  return <div className="text">{text.split(/(\s+)/).map((word, index) => {
    if (!/^(?:https?:|mailto:)/i.test(word)) return word
    let end = word.length
    while (end > 0 && '.,;!?)]'.includes(word[end - 1]!)) end--
    const target = word.slice(0, end)
    const href = safeLink(target)
    if (!href) return word
    return <span key={index}>
      <a href={href} target="_blank" rel="noopener noreferrer">{target}</a>
      {word.slice(end)}
    </span>
  })}</div>
})
