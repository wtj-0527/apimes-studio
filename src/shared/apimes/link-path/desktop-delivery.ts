import { base64, fromBase64, utf8, utf8Text } from './link-bytes'
import { DesktopBudget, type BudgetPool } from './desktop-budget'
import { checkSequence, DesktopOperations, operationId } from './desktop-operations'
export type Payload = string | Uint8Array
type Item = {
  seq: number
  bytes: Uint8Array
  kind: 'text' | 'binary' | 'skip'
  id?: string
  cost: number
  operationSeq?: number
}
type Fragment = {
  seq: number
  kind: Item['kind']
  size: number
  offset: number
  data: string
  operationSeq?: number
}
export type DeliveryFrame = Fragment | { ack: number }
const fragment = 8192
// A generation owns one ordered transport. Its successor resumes at the receiver's dispatch cursor.
export class DesktopDelivery {
  private out = new Map<number, Item>()
  private incoming?: {
    seq: number
    bytes: Uint8Array
    used: number
    kind: Item['kind']
    operationSeq?: number
  }
  private sent = 0
  private ack = 0
  private highest = 0
  private offset = 0
  private next = 1
  private received = 0
  private budget: DesktopBudget
  // Messages not to be handled yet. Unacknowledged, they also hold back an honest sender.
  private held?: { body: Payload; cost: number }[]
  private closed = false
  private operations = new DesktopOperations()
  private pending = new Set<string>()
  private write?: (frame: DeliveryFrame) => void
  private blocked?: () => boolean
  private immediate?: ReturnType<typeof setImmediate>
  private timer?: ReturnType<typeof setTimeout>
  constructor(
    private side: 'host' | 'device',
    private dispatch: (body: Payload) => void,
    private fail: () => void,
    options: { pool?: BudgetPool; hold?: boolean } = {}
  ) {
    this.budget = new DesktopBudget(options.pool)
    this.held = options.hold ? [] : undefined
  }
  get cursor() {
    return this.received
  }
  get confirmed() {
    return this.ack
  }
  get bytes() {
    return this.budget.sending
  }
  get congested() {
    return this.budget.congested
  }
  // Moving to another route now would send a message again from its start.
  get transferring() {
    return !!this.incoming || this.offset > 0 || this.highest > this.ack
  }
  // The budget counts 512 bytes for each message, which also limits how many can wait.
  send(body: Payload, reserved = false) {
    if (this.closed) {
      return false
    }
    const id = this.side === 'device' ? operationId(body) : undefined
    if (id && (this.pending.has(id) || this.pending.size >= 256)) {
      return false
    }
    const bytes = typeof body === 'string' ? utf8(body) : Uint8Array.from(body)
    const cost = bytes.length + 512
    if (!this.budget.fits(cost, reserved)) {
      return false
    }
    this.budget.send(cost)
    const operationSeq = id ? this.operations.assign() : undefined
    if (id) {
      this.pending.add(id)
    }
    const seq = ++this.sent
    this.out.set(seq, {
      seq,
      kind: typeof body === 'string' ? 'text' : 'binary',
      bytes,
      id,
      cost,
      operationSeq
    })
    this.flush()
    return true
  }
  retire(id: string) {
    this.pending.delete(id)
    for (const item of this.out.values()) {
      if (item.id === id) {
        item.kind = 'skip'
        this.budget.send(512 - item.cost)
        item.cost = 512
        item.bytes = new Uint8Array(0)
        if (item.seq === this.next) {
          this.offset = 0
        }
      }
    }
  }
  detach() {
    this.write = undefined
    this.blocked = undefined
    clearImmediate(this.immediate)
    this.immediate = undefined
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.incoming) {
      this.budget.receive(-this.incoming.bytes.length - 512)
      this.incoming = undefined
    }
  }
  close() {
    if (this.closed) {
      return
    }
    this.closed = true
    this.detach()
    this.out.clear()
    this.pending.clear()
    this.operations.clear()
    this.held = undefined
    this.budget.clear()
  }
  /** Handles what was held, and everything after it as it comes. */
  release() {
    const { held } = this
    this.held = undefined
    for (const { body, cost } of held ?? []) {
      if (this.closed) {
        return
      }
      this.budget.receive(-cost)
      this.dispatch(body)
    }
    if (held?.length) {
      this.write?.({ ack: this.received })
    }
  }
  validate(cursor: number) {
    if (!Number.isSafeInteger(cursor) || cursor < this.ack || cursor > this.highest) {
      throw new Error('invalid_cursor')
    }
  }
  attach(cursor: number, write: (frame: DeliveryFrame) => void, blocked: () => boolean) {
    if (this.closed) {
      throw new Error('closed')
    }
    this.validate(cursor)
    this.detach()
    this.confirm(cursor)
    this.next = cursor + 1
    this.offset = 0
    this.write = write
    this.blocked = blocked
    this.flush()
  }
  private confirm(cursor: number) {
    this.validate(cursor)
    while (this.ack < cursor) {
      const item = this.out.get(++this.ack)!
      this.budget.send(-item.cost)
      this.out.delete(this.ack)
    }
  }
  // Something that held data back has changed.
  wake() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.flush()
  }
  private flush = () => {
    if (this.immediate || this.timer || !this.write) {
      return
    }
    try {
      for (let i = 0; i < 4; i++) {
        const item = this.out.get(this.next)
        if (!item) {
          return
        }
        if (this.blocked?.()) {
          break
        }
        const { seq, kind, bytes } = item
        const offset = this.offset
        const data = bytes.subarray(offset, offset + fragment)
        this.offset += data.length
        if (this.offset === bytes.length) {
          this.offset = 0
          this.next++
          this.highest = Math.max(this.highest, seq)
        }
        this.write({
          seq,
          kind,
          size: bytes.length,
          offset,
          data: base64(data),
          operationSeq: item.operationSeq
        })
        // The write may have found its link closed and detached.
        if (!this.write) {
          return
        }
      }
      if (!this.blocked?.()) {
        this.immediate = setImmediate(() => {
          this.immediate = undefined
          this.flush()
        })
        return
      }
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.flush()
      }, 5)
    } catch {
      this.fail()
    }
  }
  receive(frame: DeliveryFrame) {
    if (!this.write || this.closed) {
      throw new Error('unbound')
    }
    if ('ack' in frame) {
      this.confirm(frame.ack)
      this.flush()
      return
    }
    const { seq, kind, size, offset, data, operationSeq } = frame
    checkSequence(seq, this.received, operationSeq)
    if (seq <= this.received) {
      return this.write({ ack: this.received })
    }
    if (
      !Number.isSafeInteger(size) ||
      size < 0 ||
      typeof data !== 'string' ||
      data.length > 10924 ||
      !['text', 'binary', 'skip'].includes(kind)
    ) {
      throw new Error('invalid_fragment')
    }
    if (kind === 'skip') {
      if (this.side !== 'host' || size || offset || data) {
        throw new Error('invalid_cancel')
      }
      if (this.incoming) {
        this.budget.receive(-this.incoming.bytes.length - 512)
      }
      this.incoming = undefined
      this.received = seq
      return this.write({ ack: seq })
    }
    if (!this.incoming) {
      try {
        this.budget.receive(size + 512)
      } catch (error) {
        // An honest sender stops at what is unacknowledged, well before this.
        if (this.held?.length) {
          return this.fail()
        }
        throw error
      }
      this.incoming = { seq, bytes: new Uint8Array(size), used: 0, kind, operationSeq }
    }
    const item = this.incoming
    const chunk = fromBase64(data)
    if (
      item.kind !== kind ||
      item.operationSeq !== operationSeq ||
      item.bytes.length !== size ||
      offset !== item.used ||
      chunk.length !== Math.min(fragment, size - offset) ||
      base64(chunk) !== data
    ) {
      throw new Error('invalid_fragment')
    }
    item.bytes.set(chunk, offset)
    item.used += chunk.length
    if (item.used !== size) {
      return
    }
    this.incoming = undefined
    this.budget.receive(-size - 512)
    const body = kind === 'text' ? utf8Text(item.bytes) : item.bytes
    this.received = seq
    if (
      this.side === 'host' &&
      typeof body === 'string' &&
      operationId(body) &&
      operationSeq === undefined
    ) {
      throw new Error('missing_operation_sequence')
    }
    if (this.accept(body, operationSeq ?? 0)) {
      if (this.held) {
        return this.hold(this.held, body, size + 512)
      }
      this.dispatch(body)
    }
    this.write?.({ ack: seq })
  }
  private hold(held: { body: Payload; cost: number }[], body: Payload, cost: number) {
    try {
      this.budget.receive(cost)
    } catch {
      return this.fail()
    }
    held.push({ body, cost })
  }
  private accept(body: Payload, seq: number) {
    if (this.side === 'device') {
      this.pending.delete(typeof body === 'string' ? JSON.parse(body)?.id : undefined)
      return true
    }
    return this.operations.accept(body, seq, (delta) => this.budget.receive(delta))
  }
}
