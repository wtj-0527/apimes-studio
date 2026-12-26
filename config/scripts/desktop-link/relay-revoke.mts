import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { session } from './product-session.mts'
const link = await session(async (_, { id }) => id)
await link.change('relay')
assert.equal(await link.call('write', { id: 1 }), 1)
link.revoke()
const start = performance.now()
while (link.paired()) {
  assert(performance.now() - start < 5000, 'revoked session stayed connected')
  await delay(10)
}
const ms = performance.now() - start
for (let i = 0; i < 80; i++) {
  await delay(100)
  assert(!link.paired(), 'revoked session reconnected')
}
console.log(JSON.stringify({ revokedAfterMs: ms }))
process.exit(0)
