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
  function execute(id: string, writes: number, live: boolean, fault: string) {
    if (!live) {
      counters.unauthorized++
    }
    if (fault === 'loss' && id === '2') {
      counters.lost++
    } else {
      if (!fault && Number(id) <= writes) {
        counters.duplicates++
      }
      writes++
      if (fault === 'duplicate' && id === '2') {
        writes++
        counters.duplicates++
      }
    }
    if (fault === 'leak' && id === '2') {
      for (let i = 0; i < 32; i++) {
        setInterval(() => {}, 60000).unref()
      }
    }
    if (!fault) {
      assert.equal(id, String(writes))
    }
    return writes
  }
  return { execute, sample, record, timers, memory, counters }
}
