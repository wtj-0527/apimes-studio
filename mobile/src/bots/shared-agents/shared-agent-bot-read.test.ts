import { expect, it, vi } from 'vitest'
import { BOTS_MOBILE_RUNTIME_CAPABILITY } from '../../../../src/shared/bot-runtime-capabilities'
import * as rpc from '../../mobile-web-shell/test-support/bridge-host-test-fakes'
import { triage } from '../send-to-bot/task-bot.test-fixture'
import { PhoneSharedAgentKeptReads } from './phone-shared-agent-kept-reads'
import { sharedAgentViewSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-shared-agents-verb'
import { readSharedAgentBot, sharedAgentAvatar } from './shared-agent-bot-read'

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }))

it("reads a shared agent from its host's answer, which leaves out the owner's own settings", async () => {
  const shared = { ...triage, id: 'bot-1', name: 'Ivy', agent: 'codex' }
  const client = rpc.createFakeRpcClient()
  client.sendRequest = async (method) =>
    rpc.rpcSuccess(
      '1',
      method === 'status.get'
        ? { capabilities: [BOTS_MOBILE_RUNTIME_CAPABILITY] }
        : { bots: [shared], botsEnabled: true, needsYou: {} }
    )
  const bot = await readSharedAgentBot(client, 'desk', { environmentId: 'env-1', botId: 'bot-1' })
  expect(bot).toMatchObject({ name: 'Ivy', agent: 'codex' })
})

it('carries the last listed face to a new page only for the same share and bot', () => {
  const kept = new PhoneSharedAgentKeptReads()
  kept.noteAnswer(
    's',
    'bots.list',
    undefined,
    rpc.rpcSuccess('1', {
      botsEnabled: true,
      bots: [{ ...triage, id: 'bot-1', avatar: 'mascot:A1', avatarColor: '#123456' }]
    })
  )
  const view = sharedAgentViewSchema.parse({
    environmentId: 'env-1',
    shareId: 's',
    botId: 'bot-1',
    botName: 'Agent',
    ownerName: 'Owner',
    link: 'offline',
    holds: false,
    held: [],
    face: kept.face('s', 'bot-1')
  })
  expect(sharedAgentAvatar('desk', view, undefined)).toEqual({
    kind: 'mascot',
    id: 'A1',
    color: '#123456'
  })
  expect(kept.face('s', 'bot-2')).toBeUndefined()
  kept.forget('s')
  expect(kept.face('s', 'bot-1')).toBeUndefined()
})
