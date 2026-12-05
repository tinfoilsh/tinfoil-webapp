import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { expect, test } from 'vitest'
import { ACCENT_CACHE_KEY } from '../src/ui/accent-cache'

// Runs public/accent.js as a page of the extension loads it, with this
// accent kept, and answers the attributes it sets on <html>.
function bootAttributes(kept: string | null) {
  const attributes = new Map<string, string>()
  runInNewContext(
    readFileSync(resolve(process.cwd(), 'public/accent.js'), 'utf8'),
    {
      localStorage: {
        getItem: (key: string) => (key === ACCENT_CACHE_KEY ? kept : null),
      },
      document: {
        documentElement: {
          setAttribute: (name: string, value: string) =>
            attributes.set(name, value),
        },
      },
    },
  )
  return attributes
}

test.each(['oak', 'teal', 'twilight', 'neutral'])(
  'a page opens in the kept accent before it paints (%s)',
  (accent) => {
    expect(bootAttributes(accent).get('data-accent')).toBe(accent)
  },
)

test.each([null, 'blue', 'orange'])(
  'a page opens in the default accent when "%s" is kept',
  (kept) => {
    expect(bootAttributes(kept).size).toBe(0)
  },
)
