import assert from 'node:assert/strict'
import { session } from './product-session.mts'
let writes = 0
const link = await session(async (_, { id }) => {
  assert.equal(id, ++writes)
  return id
})
try {
  await link.change('relay')
  const samples = []
  for (const seconds of [1, 5, 15, 60]) {
    const lost = Promise.withResolvers<void>()
    link.interruptReceipt(lost.resolve)
    const id = writes + 1
    const result = link.call('write', { id }, 90000)
    await lost.promise
    const ms = await link.restart(seconds)
    assert.equal(await result, id)
    assert.equal(writes, id)
    assert.equal(await link.call('write', { id: id + 1 }), id + 1)
    console.log(JSON.stringify({ seconds, ms, writes, ...link.stats() }))
    samples.push(ms)
  }
  assert(Math.max(...samples) < 5000)
} finally {
  link.close()
}
