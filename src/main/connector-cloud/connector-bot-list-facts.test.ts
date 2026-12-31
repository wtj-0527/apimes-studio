import { expect, it } from 'vitest'
import { CONNECTOR_ACCESS_OFF } from '../../shared/bots/connector-access'
import { connectorBotListFacts } from './connector-bot-list-facts'

it('says whether the account has Teams, and nothing before its cloud answered', () => {
  const teamsFor = (features: string[] | null) =>
    connectorBotListFacts(
      {
        status: () => 'ok',
        cloudFeatures: () => features && new Set(features),
        needsSignIn: () => false,
        takesThreadReplies: () => false,
        plan: { access: () => CONNECTOR_ACCESS_OFF }
      },
      null
    ).teams
  expect([['teams'], ['actions'], null].map(teamsFor)).toEqual([true, false, undefined])
})
