import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { isImeComposition } from './keyboard-utils'
import { cn } from './utils'

export type ComposerPicker = {
  items: readonly { id: string; name: string; detail?: string }[]
  onSelect: (id: string) => void
  onOpen?: () => () => void
  notice?: string
  loading?: boolean
}

const PROMPT_MENTION = /(?:^|\s)@([^@\r\n]*)$/
const TAB_MENTION = /(?:^|\s)\/([^\r\n]*)$/

export function useComposerPicker(
  prompts: ComposerPicker | undefined,
  tabs: ComposerPicker | undefined,
  input: string,
  setInput: (value: string) => void,
  above: boolean,
) {
  const listId = useId()
  const activeOption = useRef<HTMLLIElement>(null)
  const pendingCaret = useRef<{
    textarea: HTMLTextAreaElement
    start: number
  } | null>(null)
  const [mention, setMention] = useState<{
    textarea: HTMLTextAreaElement
    value: string
    tab: boolean
    query: string
    end: number
  } | null>(null)
  const [highlightedId, setHighlightedId] = useState<string>()
  const picker =
    mention?.value === input ? (mention.tab ? tabs : prompts) : undefined
  const onOpen = picker?.onOpen
  useEffect(() => onOpen?.(), [onOpen])

  const query = mention?.query.toLowerCase()
  const matches =
    query !== undefined
      ? picker?.items.filter(
          ({ name, detail }) =>
            name.toLowerCase().includes(query) ||
            detail?.toLowerCase().includes(query),
        )
      : undefined
  const active =
    matches?.find((item) => item.id === highlightedId) ?? matches?.[0]
  const activeId = active?.id
  const optionId = (id: string) => `${listId}-${id}`

  useEffect(() => {
    activeOption.current?.scrollIntoView({ block: 'nearest' })
  }, [activeId])

  useLayoutEffect(() => {
    const caret = pendingCaret.current
    if (!caret) return
    caret.textarea.setSelectionRange(caret.start, caret.start)
    pendingCaret.current = null
  }, [input])

  function update(textarea: HTMLTextAreaElement) {
    if (!prompts && !tabs) return
    const { value, selectionStart, selectionEnd } = textarea
    const prefix =
      selectionStart === selectionEnd ? value.slice(0, selectionEnd) : ''
    const prompt = prompts && prefix.match(PROMPT_MENTION)
    // A tab title can include slashes and email addresses. Only a standalone
    // prompt trigger starts another picker within the query.
    const tab = tabs && prefix.slice(prompt?.index).match(TAB_MENTION)
    const match = tab || prompt
    setMention(
      match
        ? { textarea, value, tab: !!tab, query: match[1], end: selectionEnd }
        : null,
    )
    setHighlightedId(undefined)
  }

  function choose(id: string) {
    if (!mention || !picker) return
    const { textarea, query, end } = mention
    const start = end - query.length - 1
    pendingCaret.current = { textarea, start }
    setMention(null)
    setInput(input.slice(0, start) + input.slice(end))
    picker.onSelect(id)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      (!active && !picker?.notice) ||
      event.shiftKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isImeComposition(event)
    )
      return false
    switch (event.key) {
      case 'Escape':
        setMention(null)
        break
      case 'Enter':
        if (active) choose(active.id)
        else if (!picker?.loading) return false
        break
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!active || !matches) return false
        const delta = event.key === 'ArrowDown' ? 1 : -1
        const next =
          (matches.indexOf(active) + delta + matches.length) % matches.length
        setHighlightedId(matches[next].id)
        break
      }
      default:
        return false
    }
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  const menuClass = cn(
    'absolute inset-x-0 bottom-full z-20 mb-2 max-h-[min(30dvh,14rem)] overflow-y-auto overscroll-contain rounded-xl border border-border-subtle bg-surface-raised p-1 shadow-lg',
    !above && 'md:bottom-auto md:top-full md:mb-0 md:mt-2',
  )
  return {
    update,
    handleKeyDown,
    textareaProps: {
      'aria-autocomplete': prompts || tabs ? ('list' as const) : undefined,
      'aria-controls': active ? listId : undefined,
      'aria-activedescendant': active ? optionId(active.id) : undefined,
      onBlur: () => setMention(null),
      onSelect: () => {
        if (
          mention &&
          (mention.textarea.selectionStart !== mention.end ||
            mention.textarea.selectionEnd !== mention.end)
        )
          setMention(null)
      },
    },
    list: picker?.notice ? (
      <div
        role="status"
        className={cn(menuClass, 'px-3 py-2 text-sm text-content-muted')}
      >
        {picker.notice}
      </div>
    ) : (
      active && (
        <ul
          role="listbox"
          aria-label={mention?.tab ? 'Open tabs' : 'Prompt library'}
          id={listId}
          className={menuClass}
        >
          {matches?.map(({ id, name, detail }) => (
            <li
              key={id}
              id={optionId(id)}
              ref={active.id === id ? activeOption : undefined}
              role="option"
              aria-selected={active.id === id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(id)}
              className={cn(
                'cursor-pointer truncate rounded-lg px-3 py-2 text-sm',
                active.id === id
                  ? 'bg-primary text-primary-foreground'
                  : 'text-content-primary hover:bg-surface-muted',
              )}
            >
              {name}
              {detail && (
                <span className="block truncate text-xs">{detail}</span>
              )}
            </li>
          ))}
        </ul>
      )
    ),
  }
}
