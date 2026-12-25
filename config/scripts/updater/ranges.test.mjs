import { expect, it, vi } from 'vitest'
import { run } from './ranges.mjs'

const fixture = { count: 12, rtt: 0 }
it('writes out-of-order ranges in plan order and counts retried bytes only once', async () => {
  let held
  let clock = 0
  const time = vi.spyOn(Date, 'now').mockImplementation(() => clock)
  const starts = []
  try {
    const result = await run({
      ...fixture,
      respond({ send, start, res }) {
        clock += 600
        starts.push(start)
        if (starts.length === 2) {
          held = send
          return
        }
        if (starts.length === 3) {
          send()
          held()
          return
        }
        if (starts.length === 4) {
          res.writeHead(503).end()
          return
        }
        send()
      }
    })
    expect(result.peak).toBeLessThanOrEqual(4)
    expect(result.redirects).toBe(1)
    expect(starts).toHaveLength(10)
    expect(new Set(starts).size).toBe(9)
    expect(starts.filter((x) => x === starts[3])).toHaveLength(2)
    const { progress } = result
    expect(progress.length).toBeGreaterThan(1)
    expect(progress.at(-1)).toMatchObject({ total: 43692, transferred: 43692, percent: 100 })
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i].percent).toBeGreaterThanOrEqual(progress[i - 1].percent)
      expect(progress[i].transferred).toBeGreaterThanOrEqual(progress[i - 1].transferred)
    }
  } finally {
    time.mockRestore()
  }
})

it('refreshes an expired cross-origin redirect without forwarding credentials', async () => {
  const result = await run({
    ...fixture,
    respond({ req, res, start, send }) {
      if (start && req.url === '/cdn/1') {
        res.writeHead(403).end()
      } else {
        send()
      }
    }
  })
  expect(result.redirects).toBe(2)
})

it('aborts every outstanding range on cancellation', async () => {
  const aborted = []
  await expect(
    run({
      ...fixture,
      aborted,
      respond({ start, send, active, token }) {
        if (!start) {
          send()
        } else if (active === 4) {
          token.cancel()
        }
      }
    })
  ).rejects.toThrow(/cancel/i)
  expect(new Set(aborted).size).toBe(4)
})

it('requests full fallback when Range is ignored even with Accept-Ranges', async () => {
  let requests = 0
  expect(
    await run({
      ...fixture,
      installer: true,
      respond({ res }) {
        requests++
        res.writeHead(200, { 'accept-ranges': 'bytes' }).end('full')
      }
    })
  ).toBe(true)
  expect(requests).toBe(1)
})

it('rejects an invalid installer before publishing the differential result', async () => {
  await expect(
    run({ ...fixture, checksum: 'invalid', respond: ({ send }) => send() })
  ).rejects.toMatchObject({ code: 'ERR_CHECKSUM_MISMATCH' })
})

it('splits a large changed block before buffering it', async () => {
  const lengths = []
  await run({
    count: 1,
    large: true,
    rtt: 0,
    respond({ start, end, send }) {
      lengths.push(end - start + 1)
      send()
    }
  })
  expect(lengths.sort()).toEqual([1048576, 2097152, 2097152])
})

it('falls back after exhausting only the failing range', async () => {
  const starts = []
  expect(
    await run({
      ...fixture,
      installer: true,
      respond({ start, res, send }) {
        starts.push(start)
        if (start === 10708) {
          res.writeHead(503).end()
        } else {
          send()
        }
      }
    })
  ).toBe(true)
  expect(starts.filter((start) => start === 10708)).toHaveLength(3)
  expect(starts.filter((start) => start === 0)).toHaveLength(1)
})
