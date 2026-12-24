const subscribers = new Set<() => void>()
let revision = 0
export const snapshot = () => revision
export function subscribe(fn: () => void) {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}
export function publish() {
  revision++
  for (const fn of subscribers) {
    fn()
  }
}
