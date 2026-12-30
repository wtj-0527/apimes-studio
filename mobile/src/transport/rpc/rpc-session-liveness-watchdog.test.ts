import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  LAN_RESUME_PROBE_TIMEOUT_MS,
  RpcSessionLivenessWatchdog
} from './rpc-session-liveness-watchdog'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function resumeWhileUploading() {
  const session = {}
  const probes: string[] = []
  let closed = false
  const watchdog = new RpcSessionLivenessWatchdog({
    transport: 'direct',
    isUploading: () => true,
    sendProbe: (_identity, id) => {
      probes.push(id)
      return true
    },
    terminate: () => {
      closed = true
    }
  })
  watchdog.start(session)
  vi.advanceTimersByTime(1)
  watchdog.probeAfterBackground(session, LAN_RESUME_PROBE_TIMEOUT_MS)
  return { watchdog, session, probes, closed: () => closed }
}

it('keeps an uploading link whose busy computer answers 1.7 s after the app returns', () => {
  const link = resumeWhileUploading()
  vi.advanceTimersByTime(1_745)
  link.watchdog.noteAuthenticatedInbound(link.session)
  link.watchdog.noteProbeReply(link.session, link.probes.at(-1)!)
  vi.advanceTimersByTime(5_000)
  expect(link.closed()).toBe(false)
  link.watchdog.stop(link.session)
})

it('still closes an uploading link that stays silent', () => {
  const link = resumeWhileUploading()
  vi.advanceTimersByTime(3_000)
  expect(link.closed()).toBe(true)
})
