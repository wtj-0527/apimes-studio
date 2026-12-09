import { describe, expect, it } from 'vitest'
import { apimesRateLimits, apimesUsageCards } from './mes-apimes-usage-cards'

const NOW = Date.parse('2026-12-10T01:00:00Z')

describe('APIMes usage on the phone', () => {
  it('reads 5h as the session, 7d as the week and keeps other windows as buckets', () => {
    const limits = apimesRateLimits(
      [
        { window: '5h', usedPercent: 23, resetAt: '2026-12-10T03:00:00Z' },
        { window: '7d', usedPercent: 41, resetAt: null },
        { window: '1d', usedPercent: 5, resetAt: null }
      ],
      NOW
    )
    expect(limits.session).toMatchObject({
      usedPercent: 23,
      windowMinutes: 300,
      resetsAt: Date.parse('2026-12-10T03:00:00Z')
    })
    expect(limits.weekly).toMatchObject({ usedPercent: 41, windowMinutes: 10080, resetsAt: null })
    expect(limits.buckets).toEqual([expect.objectContaining({ name: '1d', usedPercent: 5 })])
    expect(limits.status).toBe('ok')
  })

  it('gives each Token Plan seat its own card, titled as on APIMes', () => {
    const cards = apimesUsageCards(
      {
        planName: null,
        valid: true,
        windows: [],
        today: null,
        seats: [
          {
            id: 'a',
            name: 'Claude Max',
            platform: 'claude',
            windows: [{ window: '5h', usedPercent: 10, resetAt: null }],
            orderNo: null,
            unifiedEnabled: null
          },
          {
            id: 'b',
            name: 'Codex Pro',
            platform: 'codex',
            windows: [],
            orderNo: null,
            unifiedEnabled: null
          }
        ]
      },
      NOW
    )
    expect(cards.map((card) => [card.title, card.provider])).toEqual([
      ['Claude Max', 'claude'],
      ['Codex Pro', 'codex']
    ])
  })

  it('names a single-seat key after its plan', () => {
    const cards = apimesUsageCards(
      {
        planName: 'Token Plan Pro',
        valid: true,
        seats: [],
        today: null,
        windows: [{ window: '7d', usedPercent: 3, resetAt: null }]
      },
      NOW
    )
    expect(cards).toHaveLength(1)
    expect(cards[0]?.title).toBe('Token Plan Pro')
    expect(cards[0]?.limits?.weekly?.usedPercent).toBe(3)
  })
})
