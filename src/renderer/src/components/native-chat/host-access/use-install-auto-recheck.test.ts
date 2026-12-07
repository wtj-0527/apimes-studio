import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  INSTALL_RECHECK_INTERVAL_MS,
  INSTALL_RECHECK_WINDOW_MS,
  startInstallAutoRecheck
} from './use-install-auto-recheck'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const target = (onFound: () => void) => ({
  agent: 'qwen-code',
  environmentId: null,
  worktreeId: 'w1',
  onFound
})

it('re-reads the host until the installed agent shows up, then stops', async () => {
  const onFound = vi.fn()
  const answers = [['claude'], ['claude', 'qwen-code']]
  const read = vi.fn(async () => answers.shift() ?? [])
  startInstallAutoRecheck(target(onFound), { read })
  // The first read runs at once, the next one an interval later.
  await vi.advanceTimersByTimeAsync(0)
  expect(onFound).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(INSTALL_RECHECK_INTERVAL_MS)
  expect(onFound).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(INSTALL_RECHECK_INTERVAL_MS * 3)
  expect(read).toHaveBeenCalledTimes(2)
})

it('gives up after its window and stops on demand', async () => {
  let clock = 0
  const read = vi.fn(async () => [])
  const stop = startInstallAutoRecheck(target(vi.fn()), { read, now: () => clock })
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledOnce()
  clock = INSTALL_RECHECK_WINDOW_MS + 1
  await vi.advanceTimersByTimeAsync(INSTALL_RECHECK_INTERVAL_MS * 2)
  expect(read).toHaveBeenCalledOnce()
  stop()
})
