import { afterEach, describe, expect, it, vi } from 'vitest'
import { mascotAvatar, uploadAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { withBotSharesEmailed } from '../../../../shared/bots/sharing/bot-team-shares'
import { setMainHttpClient } from '../../../network/http-client'
import { BOT_TEAM_SHARES_METHODS } from './bots/sharing/team-shares'
import { withTeamSharingOn } from '../../../bots/team-share/team-sharing-switch.test-fixture'

withTeamSharingOn()

// Its shares reached the cloud, so their invites may be emailed.
const HOLDS_EVERY_SHARE = {
  plan: { access: () => null },
  signedInAccount: () => 'owner',
  sharesHeld: async (shareIds: string[]) => shareIds
}

function savedBot(bot: Partial<Bot>) {
  return {
    list: () => [bot],
    update: async (_id: string, edit: (saved: Partial<Bot>) => Partial<Bot>) => {
      bot = { ...bot, ...edit(bot) }
      return bot
    },
    shareEmailed: async (_id: string, shareId: string, at: number) => {
      bot = { ...bot, shares: withBotSharesEmailed(bot.shares ?? [], new Set([shareId]), at) }
    }
  }
}

describe('bots.teamShares.add', () => {
  afterEach(() => setMainHttpClient(null))
  it('emails invites one at a time, so the cloud never refuses one as a concurrent send', async () => {
    let inFlight = 0
    let most = 0
    const add = BOT_TEAM_SHARES_METHODS.find((method) => method.name === 'bots.teamShares.add')!
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these runtime fields.
    const context = {
      runtime: {
        parts: {
          bots: {
            getConnectorCloud: () => HOLDS_EVERY_SHARE,
            records: savedBot({ id: 'b1', name: 'Ada', shares: [] }),
            // The cloud answers a second send that overlaps the first with 429: not sent.
            botCloudAuth: async () => {
              inFlight += 1
              most = Math.max(most, inFlight)
              await Promise.resolve()
              await Promise.resolve()
              inFlight -= 1
              return { status: 'ok', value: inFlight === 0 }
            }
          }
        }
      }
    } as unknown as Parameters<typeof add.handler>[1]
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: add answers { bot, added }.
    const { added } = (await add.handler(
      { botId: 'b1', emails: ['a@example.com', 'b@example.com', 'c@example.com'] },
      context
    )) as { added: { kind: string; emailedAt?: number }[] }
    expect(most).toBe(1)
    expect(added.every((share) => share.kind === 'invite' && share.emailedAt !== undefined)).toBe(
      true
    )
  })

  it.each([
    ['built-in mascot', mascotAvatar('A1'), 'A1'],
    ['retired built-in mascot', mascotAvatar('S2'), 'S2'],
    ['uploaded picture', uploadAvatar('v1'), undefined],
    ['emoji', '🤖', undefined],
    ['no picture', null, undefined],
    ['unknown mascot', 'mascot:Z9', undefined]
  ])('sends mascot id only for built-in mascots (%s)', async (_label, avatar, expectedMascot) => {
    const bodies: unknown[] = []
    setMainHttpClient({
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)))
        return new Response(JSON.stringify({ sent: true }), { status: 200 })
      },
      proxySession: () => null
    })
    const add = BOT_TEAM_SHARES_METHODS.find((method) => method.name === 'bots.teamShares.add')!
    const resend = BOT_TEAM_SHARES_METHODS.find(
      (method) => method.name === 'bots.teamShares.resend'
    )!
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these runtime fields.
    const context = {
      runtime: {
        parts: {
          bots: {
            getConnectorCloud: () => HOLDS_EVERY_SHARE,
            records: savedBot({ id: 'b1', name: 'Research helper', avatar, shares: [] }),
            botCloudAuth: async <T>(op: (token: string, url: string) => Promise<T>) => ({
              status: 'ok' as const,
              value: await op('token-1', 'https://auth.example')
            })
          }
        }
      }
    } as unknown as Parameters<typeof add.handler>[1]

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: add answers { bot, added }.
    const { added } = (await add.handler(
      { botId: 'b1', emails: ['pat@example.com'] },
      context
    )) as { added: { shareId: string }[] }
    await resend.handler({ botId: 'b1', shareId: added[0]!.shareId }, context)

    expect(bodies).toHaveLength(2)
    for (const raw of bodies) {
      expect(raw).toEqual(
        expectedMascot
          ? {
              to: 'pat@example.com',
              agentName: 'Research helper',
              mascot: expectedMascot,
              requestId: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/)
            }
          : {
              to: 'pat@example.com',
              agentName: 'Research helper',
              requestId: expect.stringMatching(/^[A-Za-z0-9_-]{16,64}$/)
            }
      )
    }
  })
})

it('refuses a teammate’s invite, removal or resend in the handler too, the share list untouched', async () => {
  const update = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these context fields before refusing.
  const context = {
    runtime: { parts: { bots: { records: { update, list: () => [] } } } },
    callerScope: { kind: 'bot-share', botId: 'b1', accountId: 'a1', workspaceTier: true }
  } as unknown as Parameters<(typeof BOT_TEAM_SHARES_METHODS)[number]['handler']>[1]
  for (const [name, params] of [
    ['bots.teamShares.add', { botId: 'b1', emails: ['x@example.com'] }],
    ['bots.teamShares.remove', { botId: 'b1', shareId: 's1' }],
    ['bots.teamShares.resend', { botId: 'b1', shareId: 's1' }]
  ] as const) {
    const method = BOT_TEAM_SHARES_METHODS.find((entry) => entry.name === name)!
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each params object is that method's shape.
    await expect(method.handler(params as never, context), name).rejects.toThrow()
  }
  expect(update).not.toHaveBeenCalled()
})

it('refuses the owner’s invite, removal or resend while sharing is off, the share list untouched', async () => {
  delete process.env.APIMES_STUDIO_TEST_TEAM_SHARING
  const update = vi.fn()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these context fields before refusing.
  const context = {
    runtime: { parts: { bots: { records: { update, list: () => [] } } } },
    callerScope: { kind: 'desktop' }
  } as unknown as Parameters<(typeof BOT_TEAM_SHARES_METHODS)[number]['handler']>[1]
  for (const [name, params] of [
    ['bots.teamShares.add', { botId: 'b1', emails: ['x@example.com'] }],
    ['bots.teamShares.remove', { botId: 'b1', shareId: 's1' }],
    ['bots.teamShares.resend', { botId: 'b1', shareId: 's1' }]
  ] as const) {
    const method = BOT_TEAM_SHARES_METHODS.find((entry) => entry.name === name)!
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each params object is that method's shape.
    await expect(method.handler(params as never, context), name).rejects.toThrow(
      'Sharing with teammates is not on'
    )
  }
  expect(update).not.toHaveBeenCalled()
})
