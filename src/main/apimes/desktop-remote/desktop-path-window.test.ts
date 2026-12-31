import { afterEach, expect, it, vi } from 'vitest'
import { DesktopPathWindow } from '#shared/apimes/link-path/desktop-path-window'

afterEach(() => {
  vi.restoreAllMocks()
})
function random(seed: number) {
  let state = seed + 1
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0
    return ((state ^ (state >>> 12)) >>> 0) / 2 ** 32
  }
}
type Link = { mbps: number; latency: number; stall?: () => number; lose?: () => boolean }

// Sends until `bytes` were written and answered, with a heartbeat ping every two seconds.
function transfer(bytes: number, link: Link, pause: () => number = () => 0) {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const answers: { at: number; id: string; total: number }[] = []
  let busy = 0
  let written = 0
  let heartbeats = 0
  let largest = 0
  const window = new DesktopPathWindow((id) => answer(id))
  function answer(id: string) {
    if (!link.lose?.()) {
      const at = Math.max(answers.at(-1)?.at ?? 0, Math.max(busy, now) + 2 * link.latency)
      answers.push({ at, id, total: written })
    }
  }
  const check = () => {
    if (window.full() && !window.waiting) {
      throw new Error(`full with nothing outstanding at ${now} ms after ${written} bytes`)
    }
  }
  let beat = 2000
  let ready = 0
  let delivered = 0
  while (delivered < bytes && now < 600000) {
    if (answers.length && answers[0]!.at <= now) {
      const { id, total } = answers.shift()!
      delivered = Math.max(delivered, total)
      window.pong(id)
    } else if (now >= beat) {
      beat = now + 2000
      const id = `heartbeat-${++heartbeats}`
      answer(id)
      window.note(id)
    } else if (written < bytes && now >= ready && !window.full()) {
      written += 11000
      busy = Math.max(busy, now) + (11000 * 1.34 * 8) / (link.mbps * 1000) + (link.stall?.() ?? 0)
      window.wrote(11000)
      largest = Math.max(largest, busy - now)
      ready = now + pause()
    } else {
      const writable = written < bytes && !window.full() ? ready : Infinity
      now = Math.max(now, Math.min(answers[0]?.at ?? Infinity, beat, writable))
    }
    check()
  }
  return { ms: now, delivered, largest }
}

it('always has a mark outstanding while it is full', () => {
  for (let seed = 0; seed < 3000; seed++) {
    const next = random(seed)
    const mbps = [0.5, 2, 10, 100, 1000][Math.floor(next() * 5)]!
    const bytes = Math.min(7.5e6, mbps * 1e6)
    const lossy = next() < 0.3
    let stalled = 0
    const result = transfer(
      bytes,
      {
        mbps,
        latency: next() * 200,
        lose: () => lossy && next() < 0.2,
        stall: () => {
          const ms = next() < 0.01 ? 200 + next() * 3000 : 0
          stalled += ms
          return ms
        }
      },
      () => (next() < 0.003 ? 2500 : 0)
    )
    expect(result.delivered, `seed ${seed}`).toBeGreaterThanOrEqual(bytes)
    expect(result.ms, `seed ${seed}, ${stalled} ms stalled`).toBeLessThan(600000)
  }
})

it('recovers its rate after the round trip grows', () => {
  let sent = 0
  const link = { mbps: 50, latency: 5, stall: () => (++sent === 1500 ? grow() : 0) }
  const grow = () => {
    link.latency = 200
    return 0
  }
  const { ms } = transfer(60e6, link)
  // 13 seconds at full rate, plus time to notice.
  expect(ms).toBeLessThan(25000)
})

it.each([
  [50, 450, 25000],
  [1, 15, 60000],
  [100, 1, 2500]
])('uses a %d Mbps link with %d ms latency', (mbps, latency, limit) => {
  const bytes = Math.min(20e6, mbps * 5e6)
  const { ms, largest } = transfer(bytes, { mbps, latency })
  expect(ms).toBeLessThan(limit)
  expect(largest).toBeLessThan(1000)
})

it('bounds peer data ahead of a heartbeat even after sustained fast acknowledgements', () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const window = new DesktopPathWindow(() => {}, true)
  window.wrote(100)
  window.note('small')
  now = 300
  window.pong('small')
  let queued = 0
  while (now < 1500) {
    queued = 0
    while (!window.full()) {
      window.wrote(11000)
      queued += 11000
    }
    window.note('heartbeat')
    now += 5
    window.pong('heartbeat')
  }
  expect(queued).toBeLessThanOrEqual(128 * 1024)
})
