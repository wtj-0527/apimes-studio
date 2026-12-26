import assert from 'node:assert/strict'

// About 200 messages of 120 bytes a second, next to everything else. Both sides send and check them.
export function smallMessages(send: (body: string) => boolean) {
  const stats = { small: 0, smallReceived: 0, smallLate: 0 }
  const ended = Promise.withResolvers<void>()
  let begun = performance.now()
  let timer: NodeJS.Timeout | undefined
  const post = (body: object) => assert(send(JSON.stringify(body)), 'small message refused')
  function stop() {
    if (timer) {
      clearInterval(timer)
      timer = undefined
      post({ last: stats.small })
    }
  }
  return {
    stats,
    start() {
      begun = performance.now()
      timer = setInterval(() => {
        const due = Math.floor((performance.now() - begun) / 5)
        while (stats.small < due) {
          post({ small: ++stats.small, at: Date.now(), text: 'x'.repeat(75) })
        }
      }, 10)
    },
    // The other side stops too, and `ended` resolves once everything it sent is here.
    stop,
    ended: ended.promise,
    receive({ small, last, at }: { small?: number; last?: number; at?: number }) {
      if (small !== undefined) {
        assert.equal(small, ++stats.smallReceived, 'small message lost, repeated or out of order')
        stats.smallLate = Math.max(stats.smallLate, Date.now() - at!)
      } else if (last !== undefined) {
        assert.equal(last, stats.smallReceived, 'small messages lost')
        ended.resolve()
        stop()
      } else {
        return false
      }
      return true
    }
  }
}
