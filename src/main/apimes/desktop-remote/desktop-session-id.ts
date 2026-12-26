import { randomUUID } from 'node:crypto'
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function newDesktopSessionId(now: number) {
  const time = Math.trunc(now).toString(16).padStart(12, '0')
  return `${time.slice(0, 8)}-${time.slice(8)}-7${randomUUID().slice(15)}`
}
export function sessionOffer(value: unknown) {
  return typeof value === 'string' && uuid.test(value) ? value : undefined
}
