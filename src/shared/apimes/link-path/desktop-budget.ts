const sessionLimit = 8 * 1024 * 1024 - 65536
// Replayed operations are remembered for at most 2048 * 512 bytes.
const receiveLimit = sessionLimit + 1024 * 1024
const processLimit = 32 * 1024 * 1024
// Kept for short replies, so that a backlog of events cannot cost a request its answer.
const replyReserve = 1024 * 1024
const queueLimit = processLimit - receiveLimit

/** What sessions that share a limit hold between them. */
export type BudgetPool = {
  fits: (bytes: number, reserved: boolean) => boolean
  takes: (bytes: number) => boolean
  add: (sending: number, receiving: number) => void
}

let retained = 0
let queued = 0
// Sending and receiving are counted apart, and sending always leaves room to finish one message
// that a peer has already started. Sharing one limit made two full queues refuse each other.
const ownComputers: BudgetPool = {
  fits: (bytes, reserved) =>
    queued + bytes <= queueLimit - (reserved ? 0 : 2 * replyReserve) &&
    retained + bytes <= processLimit,
  takes: (bytes) => retained + bytes <= processLimit,
  add: (sending, receiving) => {
    queued += sending
    retained += sending + receiving
  }
}

const personSending = 8 * 1024 * 1024
const personReceiving = 12 * 1024 * 1024
const people = 3
type Held = { sending: number; receiving: number }
const total = () => ({ everyone: { sending: 0, receiving: 0 }, persons: new Map<string, Held>() })
// Agents this account shares, and agents shared with it, never take each other's room.
const totals = { host: total(), device: total() }

/** For links between two accounts: apart from the user's own computers, and bounded for each person. */
export function sharedAgentPool(side: 'host' | 'device', person: string): BudgetPool {
  const { everyone, persons } = totals[side]
  const held = () => persons.get(person) ?? { sending: 0, receiving: 0 }
  return {
    // Short replies need no room in what others may have filled.
    fits: (bytes, reserved) =>
      held().sending + bytes <= personSending + (reserved ? replyReserve : 0) &&
      (reserved || everyone.sending + bytes <= people * personSending),
    takes: (bytes) =>
      held().receiving + bytes <= personReceiving &&
      everyone.receiving + bytes <= people * personReceiving,
    add: (sending, receiving) => {
      const now = held()
      now.sending += sending
      now.receiving += receiving
      everyone.sending += sending
      everyone.receiving += receiving
      if (now.sending || now.receiving) {
        persons.set(person, now)
      } else {
        persons.delete(person)
      }
    }
  }
}

export class DesktopBudget {
  private out = 0
  private in = 0
  private paused = false
  constructor(private readonly pool: BudgetPool = ownComputers) {}
  get sending() {
    return this.out
  }
  get congested() {
    return this.paused
  }
  fits(bytes: number, reserved: boolean) {
    return (
      this.out + bytes <= sessionLimit + (reserved ? replyReserve : 0) &&
      this.pool.fits(bytes, reserved)
    )
  }
  send(delta: number) {
    this.out += delta
    this.pool.add(delta, 0)
    if (this.out >= sessionLimit * 0.75) {
      this.paused = true
    }
    if (this.out <= sessionLimit * 0.5) {
      this.paused = false
    }
  }
  receive(delta: number) {
    if (delta > 0 && (this.in + delta > receiveLimit || !this.pool.takes(delta))) {
      throw new Error('desktop_overflow')
    }
    this.in += delta
    this.pool.add(0, delta)
  }
  clear() {
    this.send(-this.out)
    this.receive(-this.in)
  }
}
