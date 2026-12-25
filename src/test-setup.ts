// Browser features that jsdom does not have and the ready-made components expect.
class Watcher {
  constructor(private seen?: (entries: unknown[]) => void) {}
  observe(target: Element) { queueMicrotask(() => this.seen?.([{ target, isIntersecting: true, intersectionRatio: 1 }])) }
  unobserve() {}
  disconnect() {}
}
if (typeof window !== 'undefined') {
  Object.assign(globalThis, { IntersectionObserver: Watcher, ResizeObserver: class extends Watcher { override observe() {} } })
  Object.assign(Element.prototype, { scrollIntoView() {}, hasPointerCapture: () => false, setPointerCapture() {}, releasePointerCapture() {} })
}
