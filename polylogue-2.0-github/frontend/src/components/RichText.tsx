import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import type { Seat } from '../api'

/** 把人类消息里的 @名字 高亮。内容按纯文本处理，不解析 HTML */
export function HumanText({ text, seats }: { text: string; seats: Pick<Seat, 'name'>[] }) {
  const names = seats.map((s) => s.name).filter(Boolean).sort((a, b) => b.length - a.length)
  const re = names.length
    ? new RegExp(`(@(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})|@[^\\s，。；、！？,.;:!?:：]+)`, 'g')
    : /(@[^\s，。；、！？,.;:!?:：]+)/g
  return (
    <span className="human-text">
      {text.split(re).map((part, i) => (i % 2 === 1 ? <span key={i} className="at">{part}</span> : part))}
    </span>
  )
}

interface HastText { type: 'text'; value: string }
interface HastEl { type: 'element'; tagName: string; properties?: { className?: string[] }; children?: (HastEl | HastText)[] }
const hastText = (n: HastEl | HastText): string => (n.type === 'text' ? n.value : (n.children ?? []).map(hastText).join(''))

function CodeBlock({ node, children }: { node?: HastEl; children?: ReactNode }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const codeEl = node?.children?.find((c): c is HastEl => c.type === 'element' && c.tagName === 'code')
  const lang = (codeEl?.properties?.className ?? []).find((c) => c.startsWith('language-'))?.slice(9) ?? ''
  const code = codeEl ? hastText(codeEl).replace(/\n$/, '') : ''
  const isDiff = lang === 'diff' || code.split('\n').some((l) => l.startsWith('@@ '))

  function copy() {
    navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1500)
    }, () => {})
  }

  return (
    <div className={`code-block ${isDiff ? 'is-diff' : ''}`}>
      <div className="code-bar">
        <span className="code-lang">{lang || (isDiff ? 'diff' : '代码')}</span>
        <button className="code-btn" type="button" onClick={copy}>{copied ? '已复制' : '复制'}</button>
      </div>
      {isDiff ? (
        <div className="diff-view">
          {code.split('\n').map((line, i) => (
            <span key={i} className={`dln ${line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : line.startsWith('@@') ? 'hd' : ''}`}>{line}</span>
          ))}
        </div>
      ) : (
        <pre>{children}</pre>
      )}
    </div>
  )
}

const MD_COMPONENTS: Components = {
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
  a: ({ children, href }) => <a href={href} rel="noreferrer">{children}</a>,
  pre: ({ node, children }) => <CodeBlock node={node as unknown as HastEl}>{children}</CodeBlock>,
}

export const MarkdownText = memo(function MarkdownText({ text }: { text: string }) {
  return <div className="md"><Markdown skipHtml components={MD_COMPONENTS}>{text}</Markdown></div>
})
