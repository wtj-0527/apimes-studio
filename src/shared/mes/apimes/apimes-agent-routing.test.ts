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
      today: { requests: 3, totalTokens: 1200, cost: 0.5 }
    })
    expect(parseApimesUsage(null)).toEqual({
      planName: null,
      valid: true,
      windows: [],
      today: null
    })
  })
})
