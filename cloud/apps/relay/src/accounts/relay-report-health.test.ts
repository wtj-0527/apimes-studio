import { describe, expect, it } from 'vitest'
import { RelayAccountMeter } from './relay-account-meter.js'
import { reportRelayAccounts } from './relay-account-report.js'
import { RELAY_REPORT_LATENCY_SAMPLES, RelayReportHealthWindow } from './relay-report-health.js'

describe('relay report health', () => {
  it('counts one window and starts the next empty', () => {
    const window = new RelayReportHealthWindow()
    window.recordAuth(true)
    window.recordAuth(false)
    window.recordReconnect()
    window.recordPhoneRejection()
    for (const ms of [10, 20, 30, 40, 200]) {
      window.recordPhoneAccepted(ms)
      window.recordControlRtt(ms * 2)
    }
    expect(window.take()).toEqual({
      phone_accepts: 5,
      phone_rejections: 1,
      auth_successes: 1,
      auth_failures: 1,
      reconnects: 1,
      rtt_p50_ms: 60,
      rtt_p95_ms: 400,
      rtt_samples: 5,
      accept_p50_ms: 30,
      accept_p95_ms: 200,
      accept_samples: 5
    })
    expect(window.take()).toMatchObject({ phone_accepts: 0, rtt_p50_ms: 0, rtt_samples: 0 })
  })

  it('bounds the latency samples but counts every one', () => {
    const window = new RelayReportHealthWindow(() => 0.999)
    for (let i = 0; i < RELAY_REPORT_LATENCY_SAMPLES * 3; i++) {
      window.recordControlRtt(5)
    }
    expect(window.take()).toMatchObject({ rtt_samples: RELAY_REPORT_LATENCY_SAMPLES * 3, rtt_p95_ms: 5 })
  })

  it('rides along in the account report and comes back when the report fails', async () => {
    const window = new RelayReportHealthWindow()
    window.recordPhoneRejection()
    window.recordAuth(false)
    const bodies: { health?: { phone_rejections: number } }[] = []
    const deps = {
      cellId: 'ovh-1',
      url: 'http://127.0.0.1:8080/api/v1/studio-plan/relay/report',
      secret: 'shared-secret-0123456789',
      meter: new RelayAccountMeter(5),
      activity: () => [],
      closePhones: () => 0,
      health: window
    }
    const failing: typeof fetch = async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      throw new Error('offline')
    }
    await expect(reportRelayAccounts({ ...deps, fetch: failing })).rejects.toThrow('offline')
    expect(bodies[0]?.health?.phone_rejections).toBe(1)
    const ok: typeof fetch = async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return Response.json({ blocked: [] })
    }
    await reportRelayAccounts({ ...deps, fetch: ok })
    // The failed window's counts were handed back and sent with the next report.
    expect(bodies[1]?.health).toMatchObject({ phone_rejections: 1, auth_failures: 1 })
    expect(window.take()).toMatchObject({ phone_rejections: 0, auth_failures: 0 })
  })
})
