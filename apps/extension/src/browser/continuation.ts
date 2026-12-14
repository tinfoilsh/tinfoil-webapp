import { BrowserError } from './errors'

// A read or text result can refer to the rest of the same observation.
// Element references start with "e" and are used separately as selectors.
const MORE = 'more:'

export function startOf(ref?: string) {
  if (!ref?.startsWith(MORE)) return 0
  const start = Number(ref.slice(MORE.length))
  if (!Number.isSafeInteger(start) || start <= 0)
    throw new BrowserError('INVALID_ACTION', 'Use the continuation ref shown.')
  return start
}

export function continueWith(action: 'read' | 'text', start: number) {
  return `repeat ${action} with the same options and ref="${MORE}${start}"`
}

export function retryFrom(start: number) {
  const position = start ? `with ref="${MORE}${start}"` : 'without ref'
  return `retry read ${position} and a larger maxTokens, keeping all other options the same, or use text`
}
