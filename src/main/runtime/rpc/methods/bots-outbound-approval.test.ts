import { expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { RpcContext } from '../core'
import { BOT_OUTBOUND_APPROVAL_METHODS } from './bots-outbound-approval'

const [setApproval] = BOT_OUTBOUND_APPROVAL_METHODS
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only id and outboundApproval.
const BOT = { id: 'support', outboundApproval: ['github'] } as unknown as Bot

function contextFor(caller: RpcContext['caller']) {
  const update = vi.fn(async (_id: string, edit: (bot: Bot) => Partial<Bot>) => ({
    ...BOT,
    ...edit(BOT)
  }))
  const runtime = {
    parts: { bots: { records: { assertEnabled: () => {}, list: () => [BOT], update } } }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only the bot records and caller.
  return { update, context: { runtime, caller } as unknown as RpcContext }
}

it("never lets an agent's CLI, the bot's own included, turn off approval of its GitHub writes", async () => {
  for (const caller of [
    { kind: 'local-cli' as const },
    { kind: 'paired-device' as const, deviceId: 'd', agent: true as const },
    undefined
  ]) {
    const off = contextFor(caller)
    await expect(
      setApproval!.handler(
        { botId: BOT.id, callerSessionId: 'bot-chat', github: false },
        off.context
      )
    ).rejects.toThrow(/in APIMes Studio/)
    expect(off.update).not.toHaveBeenCalled()
    const on = contextFor(caller)
    await expect(
      setApproval!.handler({ botId: BOT.id, github: true }, on.context)
    ).resolves.toEqual({
      github: true
    })
  }
  const person = contextFor({ kind: 'desktop' })
  await expect(
    setApproval!.handler({ botId: BOT.id, github: false }, person.context)
  ).resolves.toEqual({
    github: false
  })
})
