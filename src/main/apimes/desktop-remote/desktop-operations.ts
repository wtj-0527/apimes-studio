import { createHash } from 'node:crypto'
export type OperationBody = string | Uint8Array
export function operationId(body: OperationBody) {
  if (typeof body !== 'string') {
    return
  }
  const msg = JSON.parse(body)
  if (typeof msg?.id === 'string' && typeof msg.method === 'string') {
    if (!msg.id || msg.id.length > 128) {
      throw new Error('invalid_operation')
    }
    return msg.id
  }
}
export class DesktopOperations {
  static readonly maxNumbers = 10000
  private summaries = new Map<string, { digest: string; sequence: number }>()
  private numbers = new Map<string, number>()
  private next = 0
  private floor = 0
  assign(id: string, account: (delta: number) => void) {
    const existing = this.numbers.get(id)
    if (existing) {
      return existing
    }
    if (this.numbers.size >= DesktopOperations.maxNumbers) {
      return undefined
    }
    const sequence = this.next + 1
    this.numbers.set(id, sequence)
    this.next = Math.max(this.next, sequence)
    account(64)
    return sequence
  }
  clear(account?: (delta: number) => void) {
    account?.(-this.numbers.size * 64)
    this.summaries.clear()
    this.numbers.clear()
  }
  accept(body: OperationBody, sequence: number, account: (delta: number) => void) {
    if (typeof body !== 'string') {
      return true
    }
    const id = operationId(body)
    if (!id) {
      return true
    }
    const digest = createHash('sha256').update(body).digest('hex')
    const old = this.summaries.get(id)
    if (old && old.digest !== digest) {
      throw new Error('operation_conflict')
    }
    if (old || sequence <= this.floor) {
      return false
    }
    if (this.summaries.size === 2048) {
      const oldest = this.summaries.values().next().value!
      this.floor = Math.max(this.floor, oldest.sequence)
      this.summaries.delete(this.summaries.keys().next().value!)
    } else {
      account(512)
    }
    this.summaries.set(id, { digest, sequence })
    return true
  }
}
