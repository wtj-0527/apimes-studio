import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { measure } from './measure.mts'
import { largeTransfers } from './large-transfers.mts'
import { session } from './product-session.mts'
const [dir, seconds, fault] = process.argv.slice(2)
const duration = Number(seconds) * 1000
const outages = ['429', '502', 'timeout'] as const
const progress = { completed: 0, issued: 0, writes: 0, checkpoint: 0, outages: 0 }
let begin = performance.now()
const large = { host: largeTransfers(), device: largeTransfers() }
async function dispatch(_, { id, verify, size, data }, live) {
  large.host.verify(id, data)
  progress.writes = host.execute(String(id), progress.writes, live, fault)
  if (verify) {
    progress.checkpoint = progress.writes
  }
  return { id, ...large.host.reply(id, size) }
}
const link = await session(dispatch, true, undefined, large)
async function write(verify = false) {
  const id = ++progress.issued
  const result = await link.call('write', { id, verify, ...large.device.request(id) })
  assert.equal(result.id, id)
  large.device.verify(id, result.data)
  progress.completed++
  await delay(250)
}
const sides = ['host', 'device'].map((side) =>
  measure(dir, side, true, () => ({
    side,
    scenario: 'relay',
    route: 'relay',
    ...progress,
    ...large[side].stats,
    ...link.stats(),
    ms: performance.now() - begin
  }))
)
const [host] = sides
await link.change('relay')
// Finished reports leave AbortSignal.timeout timers behind for up to 13 seconds, so the count is
// only steady after that and still moves by about ten.
const pendingReports = 15
for (const end = performance.now() + 20000; performance.now() < end;) {
  await write()
}
begin = performance.now()
for (const side of sides) {
  side.sample()
  setInterval(side.sample, 60000).unref()
  setInterval(side.record, 5000).unref()
}
// The report service fails in every way it can, once per hour or once in a short run.
async function interrupt() {
  const period = duration >= 7200000 ? 3600000 : duration
  while (duration >= 150000 && performance.now() - begin + 100000 < duration) {
    const next = performance.now() + period
    await delay(20000, undefined, { ref: false })
    for (const mode of outages) {
      link.backend(mode)
      await delay(20000, undefined, { ref: false })
      link.backend('ok')
      progress.outages++
      await delay(5000, undefined, { ref: false })
    }
    await delay(Math.max(0, next - performance.now()), undefined, { ref: false })
  }
}
void interrupt()
while (performance.now() - begin < duration) {
  await write(!progress.checkpoint && performance.now() - begin >= 86400000)
}
assert.equal(link.stats().disconnects, 0)
assert(duration < 60000 || (large.host.stats.stalls && large.device.stats.stalls), 'no stalls')
for (const side of sides) {
  side.qualify(duration, progress.completed, pendingReports)
}
assert.equal(progress.writes, progress.completed)
process.exit(0)
