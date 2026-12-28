import { sha256 } from '@noble/hashes/sha256'
import { base64, utf8 } from './link-bytes'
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
export function checkSequence(seq: number, received: number, operationSeq?: number) {
  const positive = (value: number) => Number.isSafeInteger(value) && value >= 1
  if (
    !positive(seq) ||
    seq > received + 1 ||
    (operationSeq !== undefined && !positive(operationSeq))
  ) {
    throw new Error('invalid_sequence')
  }
}
export class DesktopOperations {
  private summaries = new Map<string, { digest: string; sequence: number }>()
  private next = 0
  private floor = 0
  assign() {
    const sequence = this.next + 1
    this.next = sequence
    return sequence
  }
  clear() {
    this.summaries.clear()
  }
  accept(body: OperationBody, sequence: number, account: (delta: number) => void) {
    if (typeof body !== 'string') {
      return true
    }
    const id = operationId(body)
    if (!id) {
      return true
    }
    const digest = base64(sha256(utf8(body)))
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
