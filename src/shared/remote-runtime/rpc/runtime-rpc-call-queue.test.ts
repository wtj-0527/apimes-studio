import { expect, it } from 'vitest'
import { RuntimeRpcCallQueuePool } from './runtime-rpc-call-queue'

it('sends what the user did in a chat at once while page loads hold every slot, in the order done', async () => {
  const pool = new RuntimeRpcCallQueuePool()
  const started: string[] = []
  const hang = (method: string) =>
    void pool.enqueue('host', method, () => {
      started.push(method)
      return new Promise(() => {})
    })
  for (let n = 0; n < 20; n++) {
    hang('bots.chatTree')
  }
  expect(started).toHaveLength(8)
  hang('bots.agentChoices')
  hang('agentSession.create')
  hang('agentSession.setOption')
  hang('agentSession.send')
  hang('agentSession.sendRecorded')
  expect(started.slice(8)).toEqual([
    'bots.agentChoices',
    'agentSession.create',
    'agentSession.setOption',
    'agentSession.send',
    'agentSession.sendRecorded'
  ])
})
