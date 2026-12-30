import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WebSocket } from 'ws'
import { RemoteRuntimeServerHeartbeat } from './remote-runtime-server-heartbeat'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function connect(heartbeat: RemoteRuntimeServerHeartbeat) {
  const bytes = { bytesRead: 0, bytesWritten: 0, writableLength: 0 }
  const peer = { open: true, bytes }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the sweep only pings, terminates and reads bufferedAmount.
  const socket = {
    bufferedAmount: 0,
    ping: () => {},
    terminate: () => {
      peer.open = false
    }
  } as unknown as WebSocket
  heartbeat.track(socket, bytes)
  heartbeat.start(() => (peer.open ? [socket] : []))
  return peer
}

it('keeps a phone whose slow upload has not finished a frame, and drops it once the bytes stop', () => {
  const heartbeat = new RemoteRuntimeServerHeartbeat(15_000)
  const phone = connect(heartbeat)
  for (let sweep = 0; sweep < 10; sweep += 1) {
    phone.bytes.bytesRead += 1_000
    vi.advanceTimersByTime(15_000)
  }
  expect(phone.open).toBe(true)
  vi.advanceTimersByTime(30_000)
  expect(phone.open).toBe(true)
  vi.advanceTimersByTime(15_000)
  expect(phone.open).toBe(false)
  heartbeat.stop()
})

it('keeps a phone draining a download, but not a dead one whose kernel buffer still takes writes', () => {
  const heartbeat = new RemoteRuntimeServerHeartbeat(15_000)
  const downloading = connect(heartbeat)
  downloading.bytes.bytesWritten = downloading.bytes.writableLength = 1_000_000
  for (let sweep = 0; sweep < 10; sweep += 1) {
    vi.advanceTimersByTime(15_000)
    downloading.bytes.writableLength -= 50_000
  }
  expect(downloading.open).toBe(true)
  heartbeat.stop()

  const other = new RemoteRuntimeServerHeartbeat(15_000)
  const dead = connect(other)
  for (let sweep = 0; sweep < 3; sweep += 1) {
    dead.bytes.bytesWritten += 2_000
    vi.advanceTimersByTime(15_000)
  }
  expect(dead.open).toBe(false)
  other.stop()
})
