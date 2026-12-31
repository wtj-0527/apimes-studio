import { describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import type { RpcContext } from '../runtime/rpc/core'
import { BOT_GITHUB_METHODS } from '../runtime/rpc/methods/bots/connectors/bots-github'
import { BOT_LINEAR_METHODS } from '../runtime/rpc/methods/bots/connectors/bots-linear'
import { makeTestBot } from '../../shared/bots/core/bot.test-fixture'
import { applyBotUpdates, type BotHostUpdates } from '../../shared/rpc-contract/bots-params'
import { EVENT_ONLY_SCHEDULE } from '../../shared/automation-event-triggers'
import type { Automation } from '../../shared/automations/automation-definition'
import type { Bot } from '../../shared/bot-types'

vi.mock('../linear/accounts/linear-login-store', () => ({ clearWorkspaceLogin: async () => {} }))

const rule = (id: string, source: string, event: string) => ({ id, source, event })

function host(github: { account: { userId: string; login: string } | null }) {
  const bots = new Map<string, Bot>(
    [
      makeTestBot({
        id: 'gh',
        github: {},
        members: [
          { id: '7', name: 'octo', source: 'github' },
          { id: 'U1', name: 'sam', source: 'slack' }
        ]
      }),
      makeTestBot({
        id: 'ln',
        linearWorkspaces: [
          { workspaceId: 'w1', workspaceName: 'One' },
          { workspaceId: 'w2', workspaceName: 'Two' }
        ],
        members: [
          { id: 'a', name: 'a', source: 'linear', workspaceId: 'w1' },
          { id: 'b', name: 'b', source: 'linear', workspaceId: 'w2' }
        ]
      }),
      makeTestBot({ id: 'ln1', linearWorkspaces: [{ workspaceId: 'w1', workspaceName: 'One' }] })
    ].map((bot) => [bot.id, bot])
  )
  const automation = (id: string, botId: string, on: unknown[], scheduled = false) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: removal reads only these fields.
    ({
      id,
      bot: { botId },
      on,
      dtstart: scheduled ? 0 : EVENT_ONLY_SCHEDULE.dtstart
    }) as unknown as Automation
  const automations = new Map(
    [
      automation('gh-only', 'gh', [rule('r1', 'github', 'pr_merged')]),
      automation('gh-mixed', 'gh', [
        rule('r2', 'github', 'ci_failed'),
        rule('r3', 'slack', 'mentioned')
      ]),
      automation('gh-scheduled', 'gh', [rule('r4', 'github', 'review')], true),
      automation('ln-kept', 'ln', [rule('r5', 'linear', 'assigned')]),
      automation('ln1-only', 'ln1', [rule('r6', 'linear', 'assigned')])
    ].map((entry) => [entry.id, entry])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the methods read only these runtime members.
  const context = {
    caller: { kind: 'desktop' },
    runtime: {
      parts: {
        bots: {
          notifyConnectorStatusChanged: () => {},
          records: {
            assertEnabled: () => {},
            list: () => [...bots.values()],
            update: async (id: string, edit: (bot: Bot) => BotHostUpdates | null) => {
              const updates = edit(bots.get(id)!)
              if (updates) {
                bots.set(id, applyBotUpdates(bots.get(id)!, updates))
              }
            }
          },
          getConnectorCloud: () => ({
            call: async (
              _path: string,
              _body: unknown,
              schema: z.ZodType,
              opts: { method: string }
            ) =>
              opts.method === 'DELETE'
                ? { ok: true, value: undefined }
                : {
                    ok: true,
                    value: schema.parse({
                      installUrl: 'https://github.com/apps/orca/installations/new',
                      account: github.account,
                      installations: [],
                      defaultBotId: null
                    })
                  }
          })
        },
        commands: {
          automations: {
            listForScope: () => ({ automations: [...automations.values()] }),
            update: async (id: string, { on }: Pick<Automation, 'on'>) => {
              automations.set(id, { ...automations.get(id)!, on })
            },
            delete: async (id: string) => automations.delete(id)
          }
        }
      }
    }
  } as unknown as RpcContext
  const rules = () =>
    Object.fromEntries(
      [...automations.values()].map((entry) => [entry.id, entry.on?.map((r) => r.id)])
    )
  return { bots, rules, context }
}

const gitHubUnlink = BOT_GITHUB_METHODS.find((m) => m.name === 'bots.github.unlink')!
const linearUnlink = BOT_LINEAR_METHODS.find((m) => m.name === 'bots.linear.unlink')!

describe('a connector unlinked in Settings', () => {
  it('takes GitHub off every bot and drops its wake rules once no GitHub user is linked', async () => {
    const { bots, rules, context } = host({ account: null })
    expect(await gitHubUnlink.handler({ removeFromBots: true }, context)).toMatchObject({
      ok: true
    })
    expect(bots.get('gh')?.github).toBeNull()
    expect(bots.get('gh')?.members.map((m) => m.id)).toEqual(['U1'])
    expect(rules()).toEqual({
      'gh-mixed': ['r3'],
      'gh-scheduled': [],
      'ln-kept': ['r5'],
      'ln1-only': ['r6']
    })
  })

  it('keeps the bots on GitHub for Reconnect, or while another GitHub user stays linked', async () => {
    const reconnect = host({ account: null })
    await gitHubUnlink.handler({}, reconnect.context)
    const another = host({ account: { userId: '9', login: 'other' } })
    await gitHubUnlink.handler({ userId: '7', removeFromBots: true }, another.context)
    for (const { bots, rules } of [reconnect, another]) {
      expect(bots.get('gh')?.github).toEqual({})
      expect(rules()['gh-only']).toEqual(['r1'])
    }
  })

  it('takes a Linear workspace off every bot, and Linear rules from those left with none', async () => {
    const { bots, rules, context } = host({ account: null })
    await linearUnlink.handler({ workspaceId: 'w1', removeFromBots: true }, context)
    expect(bots.get('ln')?.linear?.workspaceId).toBe('w2')
    expect(bots.get('ln')?.members.map((m) => m.id)).toEqual(['b'])
    expect(bots.get('ln1')?.linearWorkspaces).toEqual([])
    expect(rules()['ln-kept']).toEqual(['r5'])
    expect(rules()['ln1-only']).toBeUndefined()
  })
})
