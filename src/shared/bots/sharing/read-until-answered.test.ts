import { expect, it } from 'vitest'
import { botHomeOffers, type BotNewChatAgent } from '../settings/bot-agent-choices'
import { readUntilAnswered } from './read-until-answered'

it('offers the owner’s Codex once their computer answers, after reads that timed out', async () => {
  const offers = (ownerAgents: readonly BotNewChatAgent[] | null) =>
    botHomeOffers({ agent: 'claude' }, { state: 'loading' }, { ownerAgents })
  expect(offers(null)).toMatchObject({ agents: [{ agent: 'claude' }], readingOwner: true })

  let reads = 0
  const answer = await readUntilAnswered<BotNewChatAgent[]>(
    async () => (++reads < 3 ? null : [{ agent: 'claude' }, { agent: 'codex' }]),
    () => false,
    async () => {}
  )
  expect(offers(answer)).toEqual({
    agents: [{ agent: 'claude' }, { agent: 'codex' }],
    searchAgents: [{ agent: 'claude' }, { agent: 'codex' }],
    workspaceTabs: 'teammate'
  })
})

it('stops asking once the menu closes', async () => {
  let reads = 0
  const answer = await readUntilAnswered(
    async () => {
      reads += 1
      return null
    },
    () => reads === 2,
    async () => {}
  )
  expect(answer).toBeNull()
  expect(reads).toBe(2)
})
