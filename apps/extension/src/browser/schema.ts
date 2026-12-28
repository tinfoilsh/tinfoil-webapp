import type { BrowserAction } from '@tinfoil/chat-client/types'
import { z } from 'zod'
import { BrowserError } from './errors'

const MAX_FILL_TEXT_CHARS = 100_000

export const actionSchema = z
  .object({
    action: z.enum([
      'tabs',
      'read',
      'text',
      'screenshot',
      'click',
      'hover',
      'fill',
      'type',
      'select',
      'press',
      'scroll',
      'navigate',
      'back',
      'forward',
      'open',
      'switch',
      'close',
      'wait',
    ]),
    tabId: z.number().int().positive().optional(),
    ref: z.string().max(200).optional(),
    text: z.string().max(MAX_FILL_TEXT_CHARS).optional(),
    url: z.string().max(4_000).optional(),
    key: z
      .enum([
        'Enter',
        'Tab',
        'Escape',
        'ArrowDown',
        'ArrowUp',
        'ArrowLeft',
        'ArrowRight',
        'Backspace',
        'Space',
        'Home',
        'End',
      ])
      .optional(),
    direction: z.enum(['up', 'down']).optional(),
    screenshotId: z.string().max(200).optional(),
    x: z.number().nonnegative().optional(),
    y: z.number().nonnegative().optional(),
    interactive: z.boolean().optional(),
    diff: z.boolean().optional(),
    selector: z
      .string()
      .regex(/^e[0-9]+$/)
      .optional(),
    maxTokens: z.number().int().positive().optional(),
    depth: z.number().int().positive().optional(),
    full: z.boolean().optional(),
    maxChars: z.number().int().positive().optional(),
  })
  .strict() satisfies z.ZodType<BrowserAction>

export function webURL(value: string): string {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (
    !url ||
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new BrowserError('INVALID_URL', 'Choose an HTTP or HTTPS page.')
  return url.href
}

const WEB_STORE_HOST = 'chromewebstore.google.com'

export function controllableTabURL(tab: chrome.tabs.Tab): string {
  const value = tab.pendingUrl || tab.url || ''
  const url = URL.parse(value)
  let reason: string
  if (!url) reason = 'Chrome did not provide the address of this tab.'
  else if (url.protocol === 'chrome:' || url.protocol === 'chrome-untrusted:')
    reason = 'Chrome protects its internal pages from extension control.'
  else if (url.protocol === 'chrome-extension:')
    reason = 'The extension cannot control extension pages.'
  else if (url.protocol === 'file:')
    reason = 'The extension cannot control local files.'
  else if (!['https:', 'http:'].includes(url.protocol))
    reason = 'The extension can control only HTTP and HTTPS pages.'
  else if (url.username || url.password)
    reason =
      'The extension cannot control pages with credentials in their address.'
  else if (url.hostname === WEB_STORE_HOST)
    reason = 'Chrome protects the Chrome Web Store from extension control.'
  else return url.href
  throw new BrowserError(
    'PAGE_UNAVAILABLE',
    `${reason} Use action "open" to open a website in a new tab.`,
  )
}

const READ_ACTIONS = new Set<BrowserAction['action']>([
  'tabs',
  'read',
  'text',
  'screenshot',
  'wait',
])
export const changesPage = (action: BrowserAction) =>
  !READ_ACTIONS.has(action.action)
