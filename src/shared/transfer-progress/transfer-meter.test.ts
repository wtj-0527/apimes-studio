import { expect, it } from 'vitest'
import { createTransferMeter } from './transfer-meter'
import { formatTransferAmount, formatTransferTime, transferParts } from './transfer-words'

const MB = 1024 * 1024
const t = (_key: string, fallback: string, params: Record<string, string | number> = {}) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(params[name]))

/** One transfer on a clock the test moves. */
function transfer(total: number) {
  let time = 1_000_000
  let bytes = 0
  const meter = createTransferMeter(() => time)
  return {
    meter,
    at: (next: number) => {
      bytes = next
      meter.add(bytes, total)
    },
    wait: (ms: number) => {
      time += ms
    },
    line: () => {
      const parts = transferParts({ bytes, total }, meter.read(), t)
      return [parts.amount, parts.done, parts.detail].filter(Boolean).join(' | ')
    }
  }
}

it('smooths a bursty link into one steady speed and the time it leaves', () => {
  const job = transfer(140 * MB)
  for (let step = 1; step <= 50; step += 1) {
    // Chunks land two at a time, every other 100 ms: 2 MB a second.
    job.wait(100)
    job.at(Math.ceil(step / 2) * 0.4 * MB)
    if (step % 10 === 0) {
      job.meter.read()
    }
  }
  expect(job.line()).toBe('10.0 / 140.0 MB | 7% | 2.0 MB/s · 1 min 5 s left')
})

it('says only the percent until there is enough to measure', () => {
  const job = transfer(10 * MB)
  job.wait(100)
  job.at(MB)
  job.wait(300)
  job.at(2 * MB)
  expect(job.line()).toBe('20%')
})

it('never counts what was there before a resume, or arrives in the first burst after it', () => {
  const job = transfer(100 * MB)
  job.at(60 * MB)
  job.wait(50)
  job.at(62 * MB)
  for (let second = 1; second <= 3; second += 1) {
    job.wait(1000)
    job.at((62 + second) * MB)
    job.meter.read()
  }
  expect(job.line()).toBe('65.0 / 100.0 MB | 65% | 1.0 MB/s · 35 s left')
})

it('reads 0 with no time left once nothing arrives for 3 s, then measures afresh', () => {
  const job = transfer(100 * MB)
  const run = (from: number, to: number) => {
    for (let mb = from; mb <= to; mb += 1) {
      job.at(mb * MB)
      job.wait(500)
      job.meter.read()
    }
  }
  run(1, 10)
  expect(job.line()).toBe('10.0 / 100.0 MB | 10% | 2.0 MB/s · 45 s left')
  job.wait(1000)
  job.meter.read()
  job.wait(1000)
  expect(job.line()).toBe('10.0 / 100.0 MB | 10% | 2.0 MB/s · 45 s left')
  job.wait(1000)
  expect(job.line()).toBe('10.0 / 100.0 MB | 10% | 0 KB/s')
  run(11, 11)
  expect(job.line()).toBe('11%')
  run(12, 15)
  expect(job.line()).toBe('15.0 / 100.0 MB | 15% | 2.0 MB/s · 43 s left')
})

it('does not call a slow link stalled between two far-apart chunks', () => {
  const job = transfer(10 * MB)
  for (let chunk = 1; chunk <= 4; chunk += 1) {
    job.at(chunk * 0.5 * MB)
    for (let second = 0; second < 4; second += 1) {
      job.wait(1000)
      job.meter.read()
    }
  }
  expect(job.line()).toBe('2.0 / 10.0 MB | 20% | 128.0 KB/s · 1 min 4 s left')
})

it('drops what arrived while the app was in the background, instead of a wild speed', () => {
  const job = transfer(1000 * MB)
  for (let mb = 1; mb <= 5; mb += 1) {
    job.at(mb * MB)
    job.wait(1000)
    job.meter.read()
  }
  job.wait(60_000)
  job.at(500 * MB)
  expect(job.line()).toBe('50%')
  for (let mb = 501; mb <= 503; mb += 1) {
    job.wait(1000)
    job.at(mb * MB)
    job.meter.read()
  }
  expect(job.line()).toBe('503.0 / 1000.0 MB | 50% | 1.0 MB/s · 8 min 17 s left')
})

it('shows the amount, speed and time taken when the size is unknown', () => {
  const job = transfer(0)
  for (let second = 1; second <= 65; second += 1) {
    job.wait(1000)
    job.at(second * 0.5 * MB)
    job.meter.read()
  }
  expect(job.line()).toBe('32.5 MB | 512.0 KB/s · 1 min 5 s elapsed')
})

it('has no speed to claim for a small file that arrives at once', () => {
  const job = transfer(900)
  job.at(900)
  expect(job.line()).toBe('100%')
})

it('starts over when the file does', () => {
  const job = transfer(100 * MB)
  for (let mb = 1; mb <= 5; mb += 1) {
    job.at(mb * 10 * MB)
    job.wait(1000)
    job.meter.read()
  }
  job.at(MB)
  expect(job.line()).toBe('1%')
})

it('writes times as seconds, minutes and hours, and amounts in one unit', () => {
  expect([53, 200, 3900].map((seconds) => formatTransferTime(seconds, t))).toEqual([
    '53 s',
    '3 min 20 s',
    '1 h 5 min'
  ])
  expect(formatTransferAmount(0.004 * MB, 36 * MB)).toEqual({ bytes: '0.0', total: '36.0 MB' })
  expect(formatTransferAmount(512, 900)).toEqual({ bytes: '512', total: '900 B' })
})
