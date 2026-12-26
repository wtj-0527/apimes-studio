import assert from 'node:assert/strict'
import { createHook } from 'node:async_hooks'
import { writeFileSync, renameSync } from 'node:fs'
export function measure(dir: string, side: string, soak: boolean, report: () => object) {
  const timers: number[] = []
  const activeTimers = new Set<number>()
  if (soak) {
    createHook({
      init(id, type) {
        if (type === 'Timeout') {
          activeTimers.add(id)
        }
      },
      destroy(id) {
        activeTimers.delete(id)
      }
    }).enable()
  }
  const counters = { lost: 0, duplicates: 0, unauthorized: 0, disconnects: 0, reason: '' }
  function record(p95?: number) {
    const target = `${dir}/${side}.json`
    writeFileSync(
      `${target}.new`,
      JSON.stringify({
        ...report(),
        p95,
        memory,
        timers,
        counters
      })
    )
    renameSync(`${target}.new`, target)
  }
  function sample() {
    memory.push(process.memoryUsage().rss)
    timers.push(activeTimers.size)
    record()
  }
  const memory: number[] = []
  let last = 0
  let leaked = false
  function execute(id: string, writes: number, live: boolean, fault: string) {
    function apply() {
      const sequence = Number(id)
      if (!live) {
        counters.unauthorized++
      }
      if (sequence <= last) {
        counters.duplicates++
      }
      if (sequence > last + 1) {
        counters.lost += sequence - last - 1
      }
      last = Math.max(last, sequence)
      writes++
    }
    if (fault !== 'loss' || id !== '2') {
      apply()
    }
    if (fault === 'duplicate' && id === '2') {
      apply()
    }
    // Leaking before the first sample would only raise the baseline.
    if (fault === 'leak' && !leaked && timers.length) {
      leaked = true
      for (let i = 0; i < 32; i++) {
        setInterval(() => {}, 60000).unref()
      }
    }
    return writes
  }
  function qualify(duration: number, count: number, slack = 5) {
    sample()
    assert(!counters.duplicates && !counters.lost && !counters.unauthorized, 'invalid ledger')
    assert(timers.at(-1)! <= timers[0]! + slack, 'timer leak')
    if (duration >= 86400000) {
      const median = (samples: number[]) => samples.sort((a, b) => a - b)[30]
      assert(median(memory.slice(-60)) <= median(memory.slice(60, 120)) * 1.1)
      assert(count >= 10000)
    }
  }
  return { execute, sample, record, qualify, counters }
}
