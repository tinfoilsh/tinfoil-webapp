import { vi } from 'vitest'

type Watch = {
  callback: IntersectionObserverCallback
  observer: IntersectionObserver
  targets: Set<Element>
}

// Stands in for the browser's IntersectionObserver, which Happy DOM never
// calls back. What is observed comes into view when the test reveals it,
// or as it is observed when `inView` is set.
export function stubIntersections({ inView = false } = {}) {
  const watches = new Set<Watch>()
  const enter = ({ callback, observer, targets }: Watch) =>
    callback(
      [...targets].map(
        (target) =>
          ({ target, isIntersecting: true }) as IntersectionObserverEntry,
      ),
      observer,
    )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly watch: Watch
      constructor(callback: IntersectionObserverCallback) {
        this.watch = {
          callback,
          observer: this as unknown as IntersectionObserver,
          targets: new Set(),
        }
        watches.add(this.watch)
      }
      observe(target: Element) {
        this.watch.targets.add(target)
        if (inView) enter(this.watch)
      }
      unobserve(target: Element) {
        this.watch.targets.delete(target)
      }
      takeRecords() {
        return []
      }
      disconnect() {
        watches.delete(this.watch)
      }
    },
  )
  return {
    observed: () => [...watches].flatMap(({ targets }) => [...targets]),
    reveal: () => [...watches].forEach(enter),
  }
}
