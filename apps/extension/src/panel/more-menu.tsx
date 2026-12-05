import { logError } from '@tinfoil/chat-client/logging'
import { RESPONSE_LANGUAGES } from '@tinfoil/chat-client/response-language'
import { cn } from '@tinfoil/chat-ui/utils'
import { TfBoxCheckmark, TfHorizontalEllipsis } from '@tinfoilsh/tinfoil-icons'
import {
  TfChevronLeftAnimated,
  TfChevronRightAnimated,
} from '@tinfoilsh/tinfoil-icons/animated'
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { replyLanguage, useSetting } from '../settings'

const ITEM_SELECTOR = '[role="menuitem"], [role="menuitemradio"]'
const ITEM_CLASS_NAME =
  'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-content-secondary transition-colors hover:bg-surface-card/70 hover:text-content-primary focus:outline-none focus-visible:bg-surface-card/70 focus-visible:text-content-primary'
const OPEN_BUTTON_CLASS_NAME =
  'border-border-subtle bg-surface-chat text-content-primary'

type Page = 'main' | 'language'

// The panel's occasional actions, behind one button: the extension's
// settings, and the language replies are written in.
export function MoreMenu({ buttonClassName }: { buttonClassName: string }) {
  const [page, setPage] = useState<Page>()
  const [language, setLanguage] = useSetting(replyLanguage)
  const container = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  // The item a page focuses as it opens.
  const focusOnOpen = useRef<string>(undefined)
  const isOpen = page !== undefined

  const close = (restoreFocus: boolean) => {
    setPage(undefined)
    if (restoreFocus) trigger.current?.focus()
  }

  useEffect(() => {
    if (!isOpen) return
    const dismissOutside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !container.current?.contains(event.target)
      )
        setPage(undefined)
    }
    document.addEventListener('mousedown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    return () => {
      document.removeEventListener('mousedown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
    }
  }, [isOpen])

  useEffect(() => {
    const items = [
      ...(menu.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []),
    ]
    const wanted = focusOnOpen.current
    const target =
      (wanted && items.find((item) => item.dataset.item === wanted)) ||
      items.find((item) => item.getAttribute('aria-checked') === 'true') ||
      items[0]
    target?.focus()
    target?.scrollIntoView({ block: 'nearest' })
    focusOnOpen.current = undefined
  }, [page])

  const open = (next: Page, focus?: string) => {
    focusOnOpen.current = focus
    setPage(next)
  }

  const navigate = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [
      ...(menu.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []),
    ]
    const current = items.indexOf(document.activeElement as HTMLElement)
    const move = (index: number) => {
      event.preventDefault()
      items[(index + items.length) % items.length]?.focus()
    }
    if (event.key === 'ArrowDown') move(current + 1)
    else if (event.key === 'ArrowUp') move(current - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(items.length - 1)
    // Tab leaves the menu, going on from its button.
    else if (event.key === 'Tab') close(true)
    else if (
      event.key === 'Escape' ||
      (event.key === 'ArrowLeft' && page === 'language')
    ) {
      event.preventDefault()
      if (page === 'language') open('main', 'language')
      else close(true)
    }
  }

  return (
    <div ref={container} className="relative">
      <button
        ref={trigger}
        type="button"
        className={cn(buttonClassName, isOpen && OPEN_BUTTON_CLASS_NAME)}
        aria-label="More"
        title="More"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => (isOpen ? close(false) : open('main'))}
      >
        <TfHorizontalEllipsis className="h-4 w-4" aria-hidden="true" />
      </button>
      {page && (
        <div
          ref={menu}
          role="menu"
          aria-label={page === 'language' ? 'Reply language' : 'More'}
          onKeyDown={navigate}
          className="absolute right-0 top-full z-50 mt-1 flex w-60 flex-col rounded-lg border border-border-subtle bg-surface-chat p-1 shadow-lg"
        >
          {page === 'main' ? (
            <>
              <button
                type="button"
                role="menuitem"
                className={ITEM_CLASS_NAME}
                onClick={() => {
                  close(false)
                  chrome.runtime
                    .openOptionsPage()
                    .catch((cause) =>
                      logError('Unable to open settings', cause),
                    )
                }}
              >
                Extension settings
              </button>
              <button
                type="button"
                role="menuitem"
                data-item="language"
                aria-haspopup="menu"
                className={ITEM_CLASS_NAME}
                onClick={() => open('language')}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowRight') return
                  event.preventDefault()
                  open('language')
                }}
              >
                <span className="flex-1">Language</span>
                <span className="max-w-[45%] truncate text-xs text-content-muted">
                  {language}
                </span>
                <TfChevronRightAnimated
                  className="h-4 w-4 flex-none text-content-muted"
                  aria-hidden="true"
                />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                className={cn(ITEM_CLASS_NAME, 'font-medium')}
                onClick={() => open('main', 'language')}
              >
                <TfChevronLeftAnimated
                  className="h-4 w-4 flex-none"
                  aria-hidden="true"
                />
                Reply language
              </button>
              <div className="mx-3 my-1 border-t border-border-subtle" />
              <div className="max-h-72 overflow-y-auto">
                {RESPONSE_LANGUAGES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="menuitemradio"
                    aria-checked={option === language}
                    className={cn(
                      ITEM_CLASS_NAME,
                      option === language && 'text-content-primary',
                    )}
                    onClick={() => {
                      setLanguage(option)
                      close(true)
                    }}
                  >
                    <span className="flex-1">{option}</span>
                    {option === language && (
                      <TfBoxCheckmark
                        className="h-4 w-4 flex-none text-highlight"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
