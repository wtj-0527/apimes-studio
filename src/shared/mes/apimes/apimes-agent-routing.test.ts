import { describe, expect, it } from 'vitest'
import {
  apimesCodexArgs,
  apimesKeyHint,
  parseApimesUsage,
  readApimesKey,
  withApimesCodexArgs,
  withoutApimesCodexArgs
} from './apimes-agent-routing'

const BASE = 'https://www.apimes.com'

describe('APIMes agent routing', () => {
  it('points Codex at the APIMes Responses endpoint without quoting', () => {
    expect(apimesCodexArgs(`${BASE}/`)).toBe(
      '-c model_provider=mes_apimes -c model_providers.mes_apimes.name=APIMes ' +
        '-c model_providers.mes_apimes.base_url=https://www.apimes.com/v1 ' +
        '-c model_providers.mes_apimes.env_key=MES_APIMES_KEY ' +
        '-c model_providers.mes_apimes.wire_api=responses'
    )
  })

  it('keeps the user own Codex arguments around the APIMes flags', () => {
    const own = '--search -c model_reasoning_effort=high'
    const routed = withApimesCodexArgs(own, BASE)
    expect(routed.startsWith(own)).toBe(true)
    expect(withoutApimesCodexArgs(routed)).toBe(own)
    // Re-applying replaces instead of duplicating.
    expect(withApimesCodexArgs(routed, BASE)).toBe(routed)
    expect(withoutApimesCodexArgs(apimesCodexArgs(BASE))).toBe('')
  })

  it('reads the key only when Claude Code points at APIMes', () => {
    const env = { ANTHROPIC_BASE_URL: `${BASE}/`, ANTHROPIC_AUTH_TOKEN: ' sk-abc ' }
    expect(readApimesKey(env, BASE)).toBe('sk-abc')
    expect(readApimesKey({ ...env, ANTHROPIC_BASE_URL: 'https://other.example' }, BASE)).toBeNull()
    expect(readApimesKey({ ANTHROPIC_BASE_URL: BASE }, BASE)).toBeNull()
  })

  it('never shows a usable key', () => {
    expect(apimesKeyHint('sk-1234567890abcd')).toBe('sk-••••abcd')
    expect(apimesKeyHint('short')).toBe('••••')
  })

  it('narrows the usage response', () => {
    expect(
      parseApimesUsage({
        isValid: true,
        planName: 'Token Plan',
        token_plan: {
          windows: [{ window: '7d', used_percent: 140, reset_at: '2026-12-10T07:27:14Z' }]
        },
        usage: { today: { requests: 3, total_tokens: 1200, cost: 0.5 } }
      })
    ).toEqual({
      planName: 'Token Plan',
      valid: true,
      windows: [{ window: '7d', usedPercent: 100, resetAt: '2026-12-10T07:27:14Z' }],
      seats: [],
      today: { requests: 3, totalTokens: 1200 }
    })
    expect(parseApimesUsage(null)).toEqual({
      planName: null,
      valid: true,
      windows: [],
      seats: [],
      today: null
    })
  })

  it('reads the unified key summary', () => {
    expect(
      parseApimesUsage({
        isValid: true,
        planName: 'Token Plan',
        token_plan_summary: {
          today_cost: 1.2,
          seats: [
            {
              name: 'Claude Max',
              order_no: 'apm_TP-1',
              platform: 'claude',
              unified_enabled: false,
              windows: [{ window: '5h', used_percent: 23, reset_at: '2026-12-03T15:00:00Z' }]
            },
            { name: 'Codex-01', order_no: 'apm_TP-2', platform: 'gemini', windows: [] }
          ]
        },
        rate_limits: [
          { window: '5h', used: 23, remaining: 77, reset_at: '2026-12-03T15:00:00Z' },
          { window: '7d', used: 41, remaining: 59 }
        ]
      })
    ).toEqual({
      planName: 'Token Plan',
      valid: true,
      windows: [
        { window: '5h', usedPercent: 23, resetAt: '2026-12-03T15:00:00Z' },
        { window: '7d', usedPercent: 41, resetAt: null }
      ],
      seats: [
        {
          id: 'apm_TP-1',
          name: 'Claude Max',
          platform: 'claude',
          windows: [{ window: '5h', usedPercent: 23, resetAt: '2026-12-03T15:00:00Z' }],
          orderNo: 'apm_TP-1',
          unifiedEnabled: false
        },
        // An unknown or missing platform shows no logo rather than a wrong one; an older APIMes
        // without the switch reports null, which hides it.
        {
          id: 'apm_TP-2',
          name: 'Codex-01',
          platform: null,
          windows: [],
          orderNo: 'apm_TP-2',
          unifiedEnabled: null
        }
      ],
      today: null
    })
  })
})
