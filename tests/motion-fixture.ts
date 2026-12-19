import { beforeEach, vi } from 'vitest'

const QUERY = 'prefers-reduced-motion'
// Framer Motion reads the preference once from the query it first asks for,
// then follows that query's changes, so every test changes this one.
const media = window.matchMedia(`(${QUERY})`)
let reduce = false
Object.defineProperty(media, 'matches', { get: () => reduce })

// The user asks for less motion, or no longer does.
export function preferReducedMotion(next: boolean) {
  reduce = next
  media.dispatchEvent(new Event('change'))
}

// Each test starts without asking for less motion.
export function followMotionPreference() {
  const matchMedia = window.matchMedia.bind(window)
  beforeEach(() => {
    preferReducedMotion(false)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      query.includes(QUERY) ? media : matchMedia(query),
    )
  })
}
