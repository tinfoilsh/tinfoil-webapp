import { useEffect, useState, type RefObject } from 'react'

// How far outside its scroll container's view an element counts as near.
const PREFETCH_MARGIN = '256px'
const SCROLL_ROOT = '[data-scroll-container]'

// Whether an element, while watched, has come near its scroll container's
// view. It stays near once it has, and is near at once where the browser
// cannot tell.
export function useNearViewport(
  element: RefObject<Element | null>,
  watch: boolean,
): boolean {
  const [near, setNear] = useState(false)
  const observable = typeof IntersectionObserver !== 'undefined'
  useEffect(() => {
    const target = element.current
    if (!watch || near || !observable || !target) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { root: target.closest(SCROLL_ROOT), rootMargin: PREFETCH_MARGIN },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [element, watch, near, observable])
  return near || !observable
}
