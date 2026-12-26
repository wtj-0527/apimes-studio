import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { session } from './product-session.mts'
const link = await session(async (_, { id }) => id)
await link.change('relay')
assert.equal(await link.call('write', { id: 1 }), 1)
// Revocation checks must return to their normal pace once a failing service recovers.
link.backend('502')
await delay(16000)
link.backend('ok')
await delay(8000)
link.revoke()
const start = performance.now()
while (link.live() || link.stats().disconnects !== 2) {
  assert(performance.now() - start < 3000, 'revoked session stayed connected')
  await delay(10)
}
const ms = performance.now() - start
for (let i = 0; i < 80; i++) {
  await delay(100)
  assert(!link.live(), 'revoked session reconnected')
}
console.log(JSON.stringify({ revokedAfterMs: ms }))
process.exit(0)
