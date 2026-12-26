import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { session } from './product-session.mts'

let produced = 0,
  received = 0,
  finals = 0
const source = createHash('sha256')
const target = createHash('sha256')
let last = 0
const gaps: number[] = []
const link = await session(
  async () => {
    finals++
    return received
  },
  false,
  (bytes) => {
    const now = performance.now()
    if (last) {
      gaps.push(now - last)
    }
    last = now
    assert.equal(Buffer.from(bytes).readUInt32LE(), ++received)
    target.update(bytes)
  }
)
try {
  await link.change('direct')
  const timer = setInterval(() => {
    const block = Buffer.alloc(4 + 320 * 4)
    block.writeUInt32LE(++produced)
    for (let i = 0; i < 320; i++) {
      block.writeFloatLE(Math.sin(((produced * 320 + i) * Math.PI) / 40), 4 + i * 4)
    }
    source.update(block)
    assert(link.binary(block))
  }, 20)
  try {
    for (const route of ['peer', 'relay', 'direct', 'relay', 'peer', 'direct']) {
      await delay(1000)
      await link.change(route)
    }
  } finally {
    clearInterval(timer)
  }
  assert.equal(await link.call('finish', {}), produced)
  assert.equal(finals, 1)
  assert.equal(link.stats().disconnects, 0)
  assert.equal(target.digest('hex'), source.digest('hex'))
  const p95 = gaps.sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)]
  assert(p95 < 250)
  console.log(
    JSON.stringify({ produced, received, finals, p95, max: gaps.at(-1), ...link.stats() })
  )
} finally {
  link.close()
}
