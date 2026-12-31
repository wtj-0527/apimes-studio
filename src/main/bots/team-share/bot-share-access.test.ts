import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { botHomeActsFor, botShareAskerOf } from '../../../shared/bots/chats/bot-home-of'
import type { BotShare } from '../../../shared/bots/sharing/bot-team-shares'
import { postSlackMirrorMessage } from '../../external-conversations/slack-mirror-cloud'
import { journalCloseLabel } from '../soul-memory/bot-memory-journal'
import { askedByLine } from '../access/bot-owner-writes'
import { botTurnAskerLine, botTurnAudienceOf } from '../turns/bot-turn-audience'
import { makeTestBot } from '../core/bot.test-fixture'
import { typedByOf } from '../../runtime/rpc/callers/rpc-caller-typed-by'
import { ownerActor } from '../../runtime/rpc/methods/bots/items/owner-person'
import { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { botShareAsker } from './bot-share-chats'
import { botShareScopedView } from './bot-share-scoped-view'
import { installOrcaServerSignIn } from '../../orca-profiles/orca-server-sign-in-slot'
import { botChatPeople } from '#shared/bots/chats/bot-chat-people'
import { shownOwnerName, shownTeammateName } from '#shared/bots/sharing/shared-person-name'
import {
  otherPersonTypistWords,
  personTypistOf
} from '#shared/agent-session/journal/agent-journal-typed-by'
import { botShareListedBots, removeBotShare, type BotShareDevices } from './bot-share-access'

const alice: BotShare = {
  kind: 'account',
  shareId: 'share-alice',
  accountId: 'acct-alice',
  name: 'Alice',
  email: 'alice@example.com',
  addedAt: 1
}
const bob: BotShare = { kind: 'invite', shareId: 'share-bob', email: 'bob@example.com', addedAt: 1 }

describe('teammate access from the share list', () => {
  it('lists a teammate the bot’s row, avatar, people and connectors, never the links’ account; the owner’s Home by its id alone', () => {
    const shared = makeTestBot({
      id: 'bot-1',
      avatarColor: '#3366ff',
      members: [{ id: 'U1', name: 'Sam', source: 'slack', workspaceId: 'T1' }],
      handedPairedWorkspaces: [{ environmentId: 'env-secret', worktreeId: 'wt-secret' }],
      slack: { appId: 'A1', teamId: 'T1', ownerUserId: 'U-OWNER' },
      offerAnswers: [
        { cardId: 'card-declined', dismissed: true },
        { cardId: 'card-accepted', dismissed: true, sent: { chosen: ['owner@example.com'] } },
        { cardId: 'card-sent-only', sent: { chosen: ['ws-secret'] } }
      ],
      chatSessionId: 'owner-home',
      shares: [alice]
    })
    const [listed] = botShareListedBots([shared], { botId: 'bot-1', accountId: 'acct-alice' })
    expect(listed).toMatchObject({
      id: 'bot-1',
      name: shared.name,
      folderWorkspaceId: shared.folderWorkspaceId,
      agent: shared.agent,
      avatarColor: '#3366ff',
      members: [{ id: 'U1', name: 'Sam', source: 'slack', workspaceId: 'T1' }],
      slack: { appId: 'A1', teamId: 'T1' },
      offerAnswers: [
        { cardId: 'card-declined', dismissed: true },
        { cardId: 'card-accepted', dismissed: true }
      ],
      chatSessionId: null,
      shareViewer: { ownerHomeSessionId: 'owner-home' }
    })
    expect(JSON.stringify(listed)).not.toMatch(/secret|U-OWNER|permissionMode|owner@example\.com/)
  })

  it('never shows anyone’s email as their name, to a teammate or to the owner', () => {
    const joined = { ...alice, name: undefined, acceptedAt: 2 }
    const named = { ...alice, shareId: 's-2', accountId: 'acct-dana', name: 'Dana', acceptedAt: 2 }
    const shared = makeTestBot({ id: 'bot-1', shares: [joined, named] })
    const scope = { kind: 'bot-share' as const, botId: 'bot-1', accountId: 'acct-dana' }
    const runtime = {
      parts: {
        bots: { records: { list: () => [shared], shareRoles: { roleOf: () => undefined } } }
      }
    }
    onTestFinished(() => installOrcaServerSignIn(null))
    const listed = (account: { displayName: string | null; email: string }) => {
      installOrcaServerSignIn(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the owner's name reads only status().
        {
          status: () => ({ state: 'signed-in', userId: 'acct-owner', ...account }),
          dispose: () => {}
        } as never
      )
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the view reads only the runtime's bot list.
      const view = botShareScopedView({ callerScope: scope, runtime } as never)
      return view!['bots.list']([shared])[0]!.shareViewer!
    }
    const unnamed = listed({ displayName: null, email: 'jin@example.com' })
    expect(unnamed.ownerName).toBeNull()
    expect(unnamed.teammates.map((person) => person.name)).toEqual(['', 'Dana'])
    expect(
      listed({ displayName: 'jin@example.com', email: 'jin@example.com' }).ownerName
    ).toBeNull()
    expect(listed({ displayName: 'Jin', email: 'jin@example.com' }).ownerName).toBe('Jin')
    // The owner's own lists name the same people.
    expect(botChatPeople(shared).map((person) => person.name)).toEqual(['Teammate', 'Dana'])

    // What an older host or cloud still sends reads in the viewer's language.
    const t = (key: string) => key
    expect(shownOwnerName('jin@example.com', t)).toBe('bots.teamShare.owner')
    expect(shownOwnerName('Owner', t)).toBe('bots.teamShare.owner')
    expect(shownOwnerName('Jin', t)).toBe('Jin')
    expect(shownTeammateName('alice@example.com', t)).toBe('bots.teamShare.teammate')
    const typist = personTypistOf({
      by: 'device',
      deviceId: 'd',
      account: 'alice@example.com',
      accountId: 'acct-alice',
      own: false
    })
    expect(otherPersonTypistWords(typist!, t).name).toBe('bots.teamShare.teammate')
  })

  it('ends a removed account’s devices on that bot, and no one’s for a removed invite', async () => {
    let saved: Bot = makeTestBot({ id: 'bot-1', shares: [alice, bob] })
    const revokeBotShareDevices = vi.fn<BotShareDevices['revokeBotShareDevices']>(async () => true)
    const deps = {
      update: async (_botId: string, edit: (bot: Pick<Bot, 'shares'>) => Pick<Bot, 'shares'>) => {
        saved = { ...saved, ...edit(saved) }
        return saved
      },
      devices: { revokeBotShareDevices, mintBotShareOffer: vi.fn() },
      automations: { list: () => [], pause: async () => {} }
    }
    await removeBotShare(deps, 'bot-1', 'share-bob')
    expect(revokeBotShareDevices).not.toHaveBeenCalled()
    await removeBotShare(deps, 'bot-1', 'share-alice')
    expect(revokeBotShareDevices).toHaveBeenCalledExactlyOnceWith('bot-1', 'acct-alice')
    expect(saved.shares).toEqual([])
  })

  it('pauses only the removed teammate’s automations on that bot, and keeps them', async () => {
    const bo: BotShare = { ...alice, shareId: 'share-bo', accountId: 'acct-bo', name: 'Bo' }
    let saved: Bot = makeTestBot({ id: 'bot-1', shares: [alice, bo] })
    const automation = (id: string, botId: string, home?: string, enabled = true) => ({
      id,
      enabled,
      bot: {
        botId,
        runsIn: 'new' as const,
        resultsTo: 'chat' as const,
        ...(home ? { home } : {})
      }
    })
    const automations = [
      automation('alice-1', 'bot-1', 'acct-alice'),
      automation('alice-paused', 'bot-1', 'acct-alice', false),
      automation('alice-other-bot', 'bot-2', 'acct-alice'),
      automation('bo-1', 'bot-1', 'acct-bo'),
      automation('owner-1', 'bot-1'),
      { id: 'old-project', enabled: true }
    ]
    const pause = vi.fn(async (_ids: readonly string[]) => {})
    await removeBotShare(
      {
        update: async (_botId, edit) => {
          saved = { ...saved, ...edit(saved) }
          return saved
        },
        devices: null,
        automations: { list: () => automations, pause }
      },
      'bot-1',
      'share-alice'
    )
    expect(pause).toHaveBeenCalledExactlyOnceWith(['alice-1'])
    expect(saved.shares).toEqual([bo])
  })

  it('never puts an unnamed teammate’s email into Linear/Google asked-by text, Slack mirror posts, or agent prompts/memory', async () => {
    const unnamed: BotShare = {
      kind: 'account',
      shareId: 'share-carol',
      accountId: 'acct-carol',
      email: 'carol@example.com',
      addedAt: 1,
      acceptedAt: 2
    }
    const named: BotShare = {
      kind: 'account',
      shareId: 'share-dana',
      accountId: 'acct-dana',
      name: 'Dana',
      email: 'dana@example.com',
      addedAt: 1,
      acceptedAt: 2
    }
    const shared = makeTestBot({ id: 'bot-1', name: 'Scout', shares: [unnamed, named] })

    const turnOf = (askers: ReturnType<typeof botHomeActsFor>) => ({
      rootItemId: null,
      askers,
      askedBy: askers,
      request: null,
      actingOnRequestId: null,
      requestIds: [],
      wokenAt: null
    })

    // 1. Linear / Google "asked by" attribution (both Home and non-Home teammate chats).
    const homeAsk = botHomeActsFor(shared, { accountId: 'acct-carol' })
    const homeAskedBy = askedByLine({
      bot: shared,
      turn: turnOf(homeAsk),
      inConversation: false
    })
    expect(homeAskedBy).toBe('asked by acct-carol via Scout')
    expect(homeAskedBy).not.toContain('carol@example.com')

    const chatAsk = [
      botShareAsker(shared, { kind: 'bot-share', botId: 'bot-1', accountId: 'acct-carol' })
    ]
    const chatAskedBy = askedByLine({
      bot: shared,
      turn: turnOf(chatAsk),
      inConversation: false
    })
    expect(chatAskedBy).toBe('asked by Teammate via Scout')
    expect(chatAskedBy).not.toContain('carol@example.com')

    // Named teammate keeps their display name.
    expect(
      askedByLine({
        bot: shared,
        turn: turnOf(botHomeActsFor(shared, { accountId: 'acct-dana' })),
        inConversation: false
      })
    ).toBe('asked by Dana via Scout')

    // 2. Agent prompt, memory journal, and item-change actor never carry the email.
    const promptLine = botTurnAskerLine(
      botTurnAudienceOf(homeAsk),
      botShareAskerOf(shared, 'acct-carol')
    )
    expect(promptLine).not.toContain('carol@example.com')
    expect(
      journalCloseLabel({
        actor: { kind: 'bot', botId: 'bot-1', chatId: 'chat-1' },
        actsFor: homeAsk
      })
    ).not.toContain('carol@example.com')

    const actor = ownerActor(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ownerActor reads caller, callerScope, and runtime.parts.bots.records only.
      {
        runtime: {
          parts: { bots: { records: { assertEnabled: () => {}, list: () => [shared] } } }
        },
        caller: { kind: 'paired-device', deviceId: 'dev-carol' },
        callerScope: { kind: 'bot-share', botId: 'bot-1', accountId: 'acct-carol' }
      } as never
    )
    expect(actor.person).toEqual({ accountId: 'acct-carol', name: 'Teammate' })

    // 3. Mirrored Slack post author uses pairedDeviceTypist -> typedByOf -> postSlackMirrorMessage.
    const dir = mkdtempSync(join(tmpdir(), 'bot-share-slack-mirror-'))
    const prevSwitch = process.env.APIMES_STUDIO_TEST_TEAM_SHARING
    process.env.APIMES_STUDIO_TEST_TEAM_SHARING = '1'
    try {
      const server = new OrcaRuntimeRpcServer({
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: pairedDeviceTypist reads only runtime.parts.bots.records.list().
        runtime: {
          parts: {
            bots: {
              onBotsWritten: () => () => {},
              records: {
                list: () => [shared],
                shareRoles: { onAccessChanged: () => () => {}, endSignIns: () => {} }
              }
            },
            events: { mobileNotifications: { configureDismissalStore: () => {} } },
            host: { setHasPairedRemoteClients: () => {} },
            browser: { republishClientHostedBrowserRows: () => {} },
            sidebar: {},
            window: {}
          }
        } as never,
        userDataPath: dir
      })
      server['parts'].identity.load()
      const device = await server.getBotShareDevices()!.add({
        botId: 'bot-1',
        accountId: 'acct-carol',
        scope: 'runtime',
        devicePublicKeyB64: Buffer.from(nacl.sign.keyPair().publicKey).toString('base64')
      })
      const typedBy = typedByOf({
        caller: { kind: 'paired-device', deviceId: device.deviceId },
        runtime: {
          parts: {
            host: {
              pairedDeviceAccount: (deviceId, claim) => server.pairedDeviceTypist(deviceId, claim)
            },
            bots: {}
          }
        }
      })
      // Their connection's claim names their computer alone, never who they are.
      expect(
        server.pairedDeviceTypist(device.deviceId, {
          id: 'acct-owner',
          name: 'Owner',
          computer: ' Carol’s\n\u202eMac '
        })
      ).toEqual({ id: 'acct-carol', name: 'Teammate', computer: 'Carol’sMac' })
      const posted: unknown[] = []
      const res = await postSlackMirrorMessage(
        {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: postSlackMirrorMessage calls only cloud.call for a text-only post.
          cloud: {
            cloudFeatures: () => new Set(['slack_mirror']),
            call: async (_path: string, body: unknown) => {
              posted.push(body)
              return { ok: true as const, status: 200, value: { ts: '1.0' } }
            }
          } as never,
          botId: 'bot-1',
          signal: new AbortController().signal,
          random: () => 0
        },
        {
          clientMessageId: 'msg-1',
          conversation: { source: 'slack', externalId: 'T1/C1/1.0' },
          body: {
            kind: 'message',
            role: 'user',
            blocks: [{ type: 'text', text: 'please check this' }],
            typedBy
          },
          orcaName: 'Scout'
        }
      )
      expect(res.ok).toBe(true)
      expect(posted).toHaveLength(1)
      expect(posted[0]).toMatchObject({
        author: {
          orcaName: 'Scout',
          typist: { kind: 'account', name: 'Teammate' }
        }
      })
      expect(JSON.stringify(posted[0])).not.toContain('carol@example.com')

      // Named teammate keeps their display name on mirrored Slack posts.
      const danaDevice = await server.getBotShareDevices()!.add({
        botId: 'bot-1',
        accountId: 'acct-dana',
        scope: 'runtime',
        devicePublicKeyB64: Buffer.from(nacl.sign.keyPair().publicKey).toString('base64')
      })
      expect(server.pairedDeviceTypist(danaDevice.deviceId)).toEqual({
        id: 'acct-dana',
        name: 'Dana'
      })
    } finally {
      if (prevSwitch === undefined) {
        delete process.env.APIMES_STUDIO_TEST_TEAM_SHARING
      } else {
        process.env.APIMES_STUDIO_TEST_TEAM_SHARING = prevSwitch
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
