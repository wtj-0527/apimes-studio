import { expect, it } from 'vitest'
import { botHomeOffers, type BotNewChatAgent } from '../settings/bot-agent-choices'
import { readUntilAnswered } from './read-until-answered'

const unanswered = new Error('timed out')
const refused = new Error('refused')
const isFinal = (error: unknown) => error === refused

/** How often `read` ran, and what came of it. */
async function reads<T>(read: (count: number) => T, stopped = (_count: number) => false) {
  let count = 0
  const answer = await readUntilAnswered(
    async () => read(++count),
    { stopped: () => stopped(count), isFinal },
    async () => {}
  )
  return { count, answer }
}

const fail = (error: Error) => (): never => {
  throw error
}

it('offers the owner’s Codex once their computer answers, after reads that timed out', async () => {
  const { answer } = await reads<BotNewChatAgent[]>((count) =>
    count < 3 ? fail(unanswered)() : [{ agent: 'claude' }, { agent: 'codex' }]
  )
  const agents = [{ agent: 'claude' }, { agent: 'codex' }]
  expect(
    botHomeOffers(
      { agent: 'claude' },
      { state: 'loading' },
      { ownerAgents: answer?.value ?? null, ownerReadFailed: answer === null }
    )
  ).toEqual({ agents, searchAgents: agents, workspaceTabs: 'teammate' })
})

it('gives up when every read fails, and the menu then says so instead of still reading', async () => {
  const { count, answer } = await reads(fail(unanswered))
  expect(count).toBe(4)
  expect(answer).toBeNull()
  const offers = (ownerReadFailed: boolean) =>
    botHomeOffers({ agent: 'claude' }, { state: 'loading' }, { ownerAgents: null, ownerReadFailed })
  expect(offers(false)).toMatchObject({ agents: [{ agent: 'claude' }], ownerRead: 'reading' })
  expect(offers(true)).toMatchObject({ agents: [{ agent: 'claude' }], ownerRead: 'failed' })
})

it('never asks again after a refusal', async () => {
  expect(await reads(fail(refused))).toEqual({ count: 1, answer: null })
})

it('stops asking once the menu closes', async () => {
  expect(await reads(fail(unanswered), (count) => count === 2)).toEqual({ count: 2, answer: null })
})
