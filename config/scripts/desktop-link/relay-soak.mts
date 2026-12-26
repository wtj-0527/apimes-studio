import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { measure } from './measure.mts'
import { session } from './product-session.mts'
const [dir, seconds, fault] = process.argv.slice(2)
const duration = Number(seconds) * 1000
const outages = ['429', '502', 'timeout'] as const
const progress = { completed: 0, issued: 0, writes: 0, checkpoint: 0, outages: 0 }
let begin = performance.now()
const link = await session(async (_, { id, verify }, live) => {
  progress.writes = host.execute(String(id), progress.writes, live, fault)
  if (verify) {
    progress.checkpoint = progress.writes
  }
  return id
})
const sides = ['host', 'device'].map((side) =>
  measure(dir, side, true, () => ({
    side,
    scenario: 'relay',
    route: 'relay',
    ...progress,
    ...link.stats(),
    ms: performance.now() - begin
  }))
)
const [host] = sides
await link.change('relay')
// Finished reports leave AbortSignal.timeout timers behind for up to 13 seconds, so the count is
// only steady after that and still moves by about ten.
const pendingReports = 15
for (const end = performance.now() + Math.min(20000, duration); performance.now() < end;) {
  const id = ++progress.issued
  assert.equal(await link.call('write', { id }), id)
  progress.completed++
  await delay(250)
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
  const verify = !progress.checkpoint && performance.now() - begin >= 86400000
  const id = ++progress.issued
  assert.equal(await link.call('write', { id, verify }), id)
  progress.completed++
  await delay(250)
}
assert.equal(link.stats().disconnects, 0)
for (const side of sides) {
  side.qualify(duration, progress.completed, pendingReports)
}
assert.equal(progress.writes, progress.completed)
process.exit(0)
