import type { ReactNode, RefObject } from 'react'
import { Bold, Code, Italic, Link2, List, Strikethrough } from 'lucide-react'
import { L } from './i18n'

/*
  Formato de texto ligero (estilo Markdown) para instrucciones y observaciones:
    **negrita**  *cursiva*  ~~tachado~~  `código`  [texto](https://url)
    enlaces sueltos https://...   y líneas que empiezan con "- " como lista.
  Se dibuja con elementos de React (sin innerHTML), así que el texto de un usuario
  no puede inyectar HTML ni scripts.
*/

const INLINE = /(\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<]+[^\s<.,;:!?)\]])/g

const safeUrl = (url: string) => /^https?:\/\//i.test(url) ? url : '#'

export function renderInline(text: string, keyPrefix = 'i'): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let n = 0
  for (const match of text.matchAll(INLINE)) {
    const token = match[0]
    const start = match.index ?? 0
    if (start > last) out.push(text.slice(last, start))
    const key = `${keyPrefix}-${n++}`

    if (token.startsWith('**')) out.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>)
    else if (token.startsWith('~~')) out.push(<s key={key}>{renderInline(token.slice(2, -2), key)}</s>)
    else if (token.startsWith('`')) out.push(<code key={key}>{token.slice(1, -1)}</code>)
    else if (token.startsWith('[')) {
      const [, label, url] = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/) || []
      out.push(<a key={key} href={safeUrl(url)} target="_blank" rel="noreferrer noopener">{label}</a>)
    } else if (token.startsWith('*')) out.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>)
    else out.push(<a key={key} href={safeUrl(token)} target="_blank" rel="noreferrer noopener">{token}</a>)

    last = start + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

// Texto de varias líneas: agrupa las líneas "- " en listas y respeta los saltos de línea.
export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks: ReactNode[] = []
  let list: string[] = []
  let para: string[] = []

  const flushList = () => {
    if (!list.length) return
    const k = `l${blocks.length}`
    blocks.push(<ul key={k}>{list.map((li, i) => <li key={i}>{renderInline(li, `${k}-${i}`)}</li>)}</ul>)
    list = []
  }
  const flushPara = () => {
    if (!para.length) return
    const k = `p${blocks.length}`
    blocks.push(
      <p key={k}>
        {para.flatMap((line, i) => i ? [<br key={`${k}-br${i}`} />, ...renderInline(line, `${k}-${i}`)] : renderInline(line, `${k}-${i}`))}
      </p>
    )
    para = []
  }

  for (const line of text.split(/\r?\n/)) {
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/)
    if (bullet) { flushPara(); list.push(bullet[1]) }
    else { flushList(); para.push(line) }
  }
  flushList()
  flushPara()

  return <div className={`rich ${className || ''}`}>{blocks}</div>
}

type Field = HTMLInputElement | HTMLTextAreaElement

// Envuelve la selección del campo con los marcadores indicados y deja el cursor en su lugar.
function wrapSelection(el: Field, before: string, after: string, placeholder: string) {
  const start = el.selectionStart ?? el.value.length
  const end = el.selectionEnd ?? el.value.length
  const selected = el.value.slice(start, end) || placeholder
  const value = el.value.slice(0, start) + before + selected + after + el.value.slice(end)
  return { value, selStart: start + before.length, selEnd: start + before.length + selected.length }
}

function prefixLines(el: Field, prefix: string) {
  const start = el.selectionStart ?? 0
  const end = el.selectionEnd ?? 0
  const lineStart = el.value.lastIndexOf('\n', start - 1) + 1
  const block = el.value.slice(lineStart, end)
  const replaced = block.split('\n').map(l => l.startsWith(prefix) ? l : prefix + l).join('\n')
  const value = el.value.slice(0, lineStart) + replaced + el.value.slice(end)
  return { value, selStart: lineStart + replaced.length, selEnd: lineStart + replaced.length }
}

export function FormatToolbar({
  target,
  onChange,
  allowList = false
}: {
  target: RefObject<Field | null>
  onChange: (value: string) => void
  allowList?: boolean
}) {
  const apply = (fn: (el: Field) => { value: string; selStart: number; selEnd: number }) => {
    const el = target.current
    if (!el) return
    const { value, selStart, selEnd } = fn(el)
    onChange(value)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(selStart, selEnd)
    })
  }

  const addLink = () => {
    const el = target.current
    if (!el) return
    const url = window.prompt(L('Link address (https://...)', 'Dirección del enlace (https://...)'), 'https://')
    if (!url || !/^https?:\/\/\S+$/i.test(url.trim())) return
    apply(f => wrapSelection(f, '[', `](${url.trim()})`, L('link', 'enlace')))
  }

  // onMouseDown + preventDefault: el campo no pierde la selección al pulsar el botón.
  const btn = (title: string, icon: ReactNode, action: () => void) => (
    <button
      type="button"
      className="fmt-btn"
      title={title}
      aria-label={title}
      onMouseDown={e => e.preventDefault()}
      onClick={action}
    >
      {icon}
    </button>
  )

  return (
    <div className="fmt-toolbar" role="toolbar" aria-label={L('Text formatting', 'Formato de texto')}>
      {btn(L('Bold', 'Negrita'), <Bold size={14} />, () => apply(el => wrapSelection(el, '**', '**', L('text', 'texto'))))}
      {btn(L('Italic', 'Cursiva'), <Italic size={14} />, () => apply(el => wrapSelection(el, '*', '*', L('text', 'texto'))))}
      {btn(L('Strikethrough', 'Tachado'), <Strikethrough size={14} />, () => apply(el => wrapSelection(el, '~~', '~~', L('text', 'texto'))))}
      {btn(L('Code', 'Código'), <Code size={14} />, () => apply(el => wrapSelection(el, '`', '`', L('code', 'código'))))}
      {btn(L('Link', 'Enlace'), <Link2 size={14} />, addLink)}
      {allowList && btn(L('List', 'Lista'), <List size={14} />, () => apply(el => prefixLines(el, '- ')))}
    </div>
  )
}
