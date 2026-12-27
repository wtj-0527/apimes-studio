import { it, expect } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../shared/branding/apimes-fork-mode'
import { botItemActorName } from '../../../shared/bots/items/bot-item-actor-name'
import { mcpSourceLabel } from './native-chat/mcp/native-chat-mcp-server-text'
import { pluginDisplayNameFromKey } from './plugins/list/plugin-display-name'
it('brands built-in labels while preserving plugin words containing orca', () => {
  setApimesUpstreamTestMode(false)
  expect(
    botItemActorName(
      { id: '1', kind: 'commented', actor: { kind: 'orca', why: 'wait' }, data: {}, at: 1 },
      { owner: { botId: 'bot', name: null }, madeBy: null },
      () => 'You'
    )
  ).toBe('APIMes')
  expect(mcpSourceLabel('orca', () => '')).toBe('APIMes')
  expect(pluginDisplayNameFromKey('test.orca-orcas')).toBe('APIMes Orcas')
})
