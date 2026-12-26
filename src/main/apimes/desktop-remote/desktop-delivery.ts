import { createHash } from 'node:crypto'

export type Payload = string | Uint8Array
type Item = {
  seq: number
  bytes: Buffer
  kind: 'text' | 'binary' | 'skip'
  id?: string
  cost: number
}
type Fragment = { seq: number; kind: Item['kind']; size: number; offset: number; data: string }
export type DeliveryFrame = Fragment | { ack: number }
const sessionLimit = 8 * 1024 * 1024 - 65536
const processLimit = 32 * 1024 * 1024
const fragment = 8192
let retained = 0

function requestId(body: Payload) {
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

// A generation owns one ordered transport. Its successor resumes at the receiver's dispatch cursor.
export class DesktopDelivery {
  private out = new Map<number, Item>()
  private incoming?: { seq: number; bytes: Buffer; used: number; kind: Item['kind'] }
  private sent = 0
  private ack = 0
  private highest = 0
  private offset = 0
  private next = 1
  private received = 0
  private used = 0
  private paused = false
  private closed = false
  private operations = new Map<string, { digest: string; seq: number }>()
  private operationFloor = 0
  private pending = new Set<string>()
  private write?: (frame: DeliveryFrame) => void
  private blocked?: () => boolean
  private immediate?: NodeJS.Immediate
  private timer?: NodeJS.Timeout
  constructor(
    private side: 'host' | 'device',
    private dispatch: (body: Payload) => void,
    private fail: () => void
  ) {}
  get cursor() {
    return this.received
  }
  get bytes() {
    return this.used
  }
  get congested() {
    return this.paused
  }
  private account(delta: number) {
    if (this.used + delta > sessionLimit || retained + delta > processLimit) {
      throw new Error('desktop_overflow')
    }
    retained += delta
    this.used += delta
    if (this.used >= sessionLimit * 0.75) {
      this.paused = true
    }
    if (this.used <= sessionLimit * 0.5) {
      this.paused = false
    }
  }
  send(body: Payload) {
    if (this.closed || this.out.size >= 256) {
      return false
    }
    const id = this.side === 'device' ? requestId(body) : undefined
    if (id && (this.pending.has(id) || this.pending.size >= 256)) {
      return false
    }
    const length = Buffer.byteLength(body)
    if (length + 512 + this.used > sessionLimit || retained + length + 512 > processLimit) {
      return false
    }
    const bytes = Buffer.from(body)
    const cost = length + 512
    this.account(cost)
    if (id) {
      this.pending.add(id)
    }
    const seq = ++this.sent
    this.out.set(seq, { seq, kind: typeof body === 'string' ? 'text' : 'binary', bytes, id, cost })
    this.flush()
    return true
  }
  retire(id: string) {
    this.pending.delete(id)
    for (const item of this.out.values()) {
      if (item.id === id) {
        item.kind = 'skip'
        this.account(512 - item.cost)
        item.cost = 512
        item.bytes = Buffer.alloc(0)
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
      this.account(-this.incoming.bytes.length - 512)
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
    this.account(-this.used)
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
      this.account(-item.cost)
      this.out.delete(this.ack)
    }
  }
  private flush = () => {
    if (this.immediate || this.timer || !this.write) {
      return
    }
    try {
      for (let i = 0; i < 4; i++) {
        const item = this.out.get(this.next)
        if (!item || this.next > this.ack + 32) {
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
        this.write({ seq, kind, size: bytes.length, offset, data: data.toString('base64') })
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
    const { seq, kind, size, offset, data } = frame
    if (!Number.isSafeInteger(seq) || seq < 1 || seq > this.received + 1) {
      throw new Error('invalid_sequence')
    }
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
        this.account(-this.incoming.bytes.length - 512)
      }
      this.incoming = undefined
      this.received = seq
      return this.write({ ack: seq })
    }
    if (!this.incoming) {
      this.account(size + 512)
      this.incoming = { seq, bytes: Buffer.alloc(size), used: 0, kind }
    }
    const item = this.incoming
    const chunk = Buffer.from(data, 'base64')
    if (
      item.kind !== kind ||
      item.bytes.length !== size ||
      offset !== item.used ||
      chunk.length !== Math.min(fragment, size - offset) ||
      chunk.toString('base64') !== data
    ) {
      throw new Error('invalid_fragment')
    }
    chunk.copy(item.bytes, offset)
    item.used += chunk.length
    if (item.used !== size) {
      return
    }
    this.incoming = undefined
    this.account(-size - 512)
    const body = kind === 'text' ? item.bytes.toString() : item.bytes
    this.received = seq
    if (this.accept(body)) {
      this.dispatch(body)
    }
    this.write?.({ ack: seq })
  }
  private accept(body: Payload) {
    if (typeof body !== 'string') {
      return true
    }
    if (this.side === 'device') {
      const id = JSON.parse(body)?.id
      this.pending.delete(id)
      return true
    }
    const id = requestId(body)
    if (!id) {
      return true
    }
    const digest = createHash('sha256').update(body).digest('hex')
    const old = this.operations.get(id)
    if (old && old.digest !== digest) {
      throw new Error('operation_conflict')
    }
    if (old) {
      return false
    }
    if (this.received <= this.operationFloor) {
      return false
    }
    if (this.operations.size === 2048) {
      const oldest = this.operations.values().next().value!
      this.operationFloor = Math.max(this.operationFloor, oldest.seq)
      this.operations.delete(this.operations.keys().next().value!)
    } else {
      this.account(512)
    }
    this.operations.set(id, { digest, seq: this.received })
    return true
  }
}
