import assert from 'node:assert/strict'
import { createHash, randomInt } from 'node:crypto'

// Never repeats, so a lost, doubled or misplaced fragment cannot pass.
const content = (id: unknown, size: number) =>
  createHash('shake256', { outputLength: size / 2 })
    .update(String(id))
    .digest('hex')

// Sends 1 to 4 MB up and down in turn, and stops the network for 1 to 3 seconds inside each one.
// A brief run sends 1 MB less often, and so does a slow link.
export function largeTransfers({ brief = false, limit = 30000, most = 4000000, pause = 0 } = {}) {
  const stats = { large: 0, stalls: 0 }
  let due = 0
  let begun = 0
  let fragments = 0
  let stallAt = 0
  let held: (() => void)[] | undefined
  function stall() {
    stats.stalls++
    held = []
    setTimeout(
      () => {
        const ready = held!
        held = undefined
        for (const deliver of ready) {
          deliver()
        }
      },
      randomInt(1000, 3000)
    )
  }
  return {
    stats,
    // Called for every message and route change, large or not.
    started() {
      begun = performance.now()
    },
    upload: (id: number) => ({ data: content(id, 1000000) }),
    request(id: number) {
      const now = performance.now()
      if (now < due) {
        return {}
      }
      due = now + pause + (brief ? 15000 : randomInt(6000, 10000))
      const size = brief ? 1000000 : 2 * randomInt(500000, most / 2)
      return ++stats.large % 2 ? { data: content(id, size) } : { size }
    },
    reply: (id: unknown, size?: number) => (size ? { data: content(id, size) } : {}),
    verify(id: unknown, data?: string) {
      assert(data === undefined || data === content(id, data.length), 'corrupted transfer')
    },
    // For the frames one side receives, which keep their order.
    receive(raw: string, deliver: () => void) {
      if (held) {
        held.push(deliver)
        return
      }
      deliver()
      if (raw.length < 10000) {
        return
      }
      if (raw.includes('"offset":0,')) {
        fragments = 0
        stallAt = randomInt(5, 100)
      }
      if (++fragments === stallAt) {
        stall()
      }
    },
    unstuck: () => assert(performance.now() - begun < limit, 'transfer stuck')
  }
}
