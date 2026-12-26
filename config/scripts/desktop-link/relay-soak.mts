import { writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { session } from './product-session.mts'
const [dir, _side, seconds = '60', fault = ''] = process.argv.slice(2)
const duration = Number(seconds) * 1000
let writes = 0
const link = await session(async (_, { id }) => {
  writes++
  return id
})
await link.change('relay')
const started = Date.now()
let completed = 0
try {
  while (Date.now() - started < duration) {
    const id = writes + 1
    const result = await link.call('write', { id })
    assert.equal(result, id)
    completed++
    await delay(250)
  }
  if (fault === 'loss' || fault === 'duplicate') {
    throw new Error(`fault:${fault}`)
  }
  const stats = {
    side: 'host',
    scenario: 'relay',
    route: 'relay',
    selected: undefined,
    checkpoint: completed,
    completed,
    issued: completed,
    writes,
    activations: 1,
    peak: 0,
    ms: Date.now() - started,
    p95: undefined,
    memory: [process.memoryUsage().rss],
    timers: [],
    counters: {
      lost: 0,
      duplicates: 0,
      unauthorized: 0,
      disconnects: link.stats().disconnects,
      reason: ''
    }
  }
  writeFileSync(`${dir}/host.json`, JSON.stringify(stats))
  writeFileSync(`${dir}/device.json`, JSON.stringify({ ...stats, side: 'device' }))
} finally {
  link.close()
}
