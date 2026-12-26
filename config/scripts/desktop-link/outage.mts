import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { session } from './product-session.mts'
const route = process.argv[2]
assert(['direct', 'peer'].includes(route))
const seconds = Number(process.argv[3])
assert(seconds >= 1 && seconds <= 1800)
let issued = 0,
  writes = 0
const link = await session(async (_, params) => {
  assert.equal(params.id, ++writes)
  return writes
})
async function write() {
  const id = ++issued
  assert.equal(await link.call('write', { id }), id)
}
try {
  await link.change(route)
  await write()
  assert(link.paired())
  link.outage(true)
  const start = performance.now()
  let next = 60
  while (performance.now() - start < seconds * 1000) {
    await write()
    const elapsed = (performance.now() - start) / 1000
    if (elapsed > 1) {
      assert(!link.paired())
    }
    if (elapsed >= next) {
      console.log(JSON.stringify({ route, seconds: next, issued, writes, ...link.stats() }))
      next += 60
    }
    await delay(250)
  }
  link.outage(false)
  const until = performance.now() + 10000
  while (!link.paired()) {
    assert(performance.now() < until)
    await write()
    await delay(100)
  }
  await write()
  assert.equal(issued, writes)
  assert.equal(link.stats().disconnects, 0)
  assert(link.stats().leases >= 4)
  assert(writes >= seconds)
  console.log(JSON.stringify({ route, seconds, issued, writes, recovered: true, ...link.stats() }))
} finally {
  link.close()
}
