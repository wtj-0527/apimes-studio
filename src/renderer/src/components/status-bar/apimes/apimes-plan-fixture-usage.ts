import type { ApimesUsage } from '../../../../../shared/apimes/apimes/apimes-agent-routing'

const HOUR = 60 * 60_000

/** Four plans as on the APIMes Token Plan page: one used up, one with a 5-hour window. */
export function fixtureApimesUsage(now: number): ApimesUsage {
  const at = (ms: number): string => new Date(now + ms).toISOString()
  return {
    planName: 'Token Plan',
    valid: true,
    windows: [],
    today: null,
    seats: [
      {
        id: 'apm_1',
        name: 'Claude-02',
        platform: 'claude',
        orderNo: 'apm_1',
        unifiedEnabled: true,
        windows: [
          { window: '5h', usedPercent: 0, resetAt: null },
          { window: '7d', usedPercent: 100, resetAt: at(29 * HOUR + HOUR / 2) },
          { window: '7d_fable', usedPercent: 0, resetAt: at(29 * HOUR + HOUR / 2) }
        ]
      },
      {
        id: 'apm_2',
        name: 'Claude-01',
        platform: 'claude',
        orderNo: 'apm_2',
        unifiedEnabled: true,
        windows: [{ window: '7d', usedPercent: 97, resetAt: at(42 * HOUR + HOUR / 2) }]
      },
      {
        id: 'apm_3',
        name: 'Codex-02',
        platform: 'codex',
        orderNo: 'apm_3',
        unifiedEnabled: true,
        windows: [{ window: '7d', usedPercent: 1, resetAt: at(100 * HOUR + HOUR / 2) }]
      },
      {
        id: 'apm_4',
        name: 'Codex-01',
        platform: 'codex',
        orderNo: 'apm_4',
        unifiedEnabled: true,
        windows: [{ window: '7d', usedPercent: 17, resetAt: at(149 * HOUR + HOUR / 2) }]
      }
    ]
  }
}
