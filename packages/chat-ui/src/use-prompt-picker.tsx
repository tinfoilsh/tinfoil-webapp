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

export type PromptPicker = {
  presets: readonly { id: string; name: string }[]
  onSelect: (id: string) => void
}

const PROMPT_MENTION = /(?:^|\s)@([^@\r\n]*)$/

export function usePromptPicker(
  picker: PromptPicker | undefined,
  input: string,
  setInput: (value: string) => void,
  hasMessages: boolean | undefined,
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
    query: string
    end: number
  } | null>(null)
  const [highlightedId, setHighlightedId] = useState<string>()
  const query =
    mention?.value === input ? mention.query.toLowerCase() : undefined
  const matches =
    query !== undefined
      ? picker?.presets.filter((preset) =>
          preset.name.toLowerCase().includes(query),
        )
      : undefined
  const active =
    matches?.find((preset) => preset.id === highlightedId) ?? matches?.[0]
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
    if (!picker) return
    const { value, selectionStart, selectionEnd } = textarea
    const match =
      selectionStart === selectionEnd &&
      value.slice(0, selectionEnd).match(PROMPT_MENTION)
    setMention(
      match ? { textarea, value, query: match[1], end: selectionEnd } : null,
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
      !active ||
      !matches ||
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
        choose(active.id)
        break
      case 'ArrowDown':
      case 'ArrowUp': {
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

  return {
    update,
    handleKeyDown,
    textareaProps: {
      'aria-autocomplete': picker ? ('list' as const) : undefined,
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
    list: active && (
      <ul
        role="listbox"
        aria-label="Prompt library"
        id={listId}
        className={cn(
          'absolute inset-x-0 bottom-full z-20 mb-2 max-h-[min(30dvh,14rem)] overflow-y-auto overscroll-contain rounded-xl border border-border-subtle bg-surface-raised p-1 shadow-lg',
          !hasMessages && 'md:bottom-auto md:top-full md:mb-0 md:mt-2',
        )}
      >
        {matches?.map((preset) => (
          <li
            key={preset.id}
            id={optionId(preset.id)}
            ref={active.id === preset.id ? activeOption : undefined}
            role="option"
            aria-selected={active.id === preset.id}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(preset.id)}
            className={cn(
              'cursor-pointer truncate rounded-lg px-3 py-2 text-sm',
              active.id === preset.id
                ? 'bg-primary text-primary-foreground'
                : 'text-content-primary hover:bg-surface-muted',
            )}
          >
            {preset.name}
          </li>
        ))}
      </ul>
    ),
  }
}
