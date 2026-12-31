// bots.outboundApproval.set: whether a bot's GitHub writes wait for its owner on a Needs you item.
// Anyone may turn it on; only a person in APIMes Studio or on a phone turns it off. Any agent's CLI
// (the bot's own included) is refused whatever session it claims, so a bot never frees itself.
import { BotSetOutboundApproval } from '../../../../shared/rpc-contract/bots-tools-params'
import { defineMethod, InvalidArgumentError } from '../core'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { targetBot } from './bots/tools/tools-target'

export const BOT_OUTBOUND_APPROVAL_METHODS = [
  defineMethod({
    name: 'bots.outboundApproval.set',
    permission: 'workspace',
    // The owner's alone: a teammate sharing the bot never changes what its GitHub writes need.
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotSetOutboundApproval,
    handler: async (params, context) => {
      if (!params.github && (!context.caller || isAgentRpcCaller(context.caller))) {
        throw new InvalidArgumentError(
          "Turn off approval for a bot's GitHub writes in APIMes Studio: the bot's settings › Connectors › GitHub."
        )
      }
      const bot = await context.runtime.parts.bots.records.update(
        targetBot(params, context).id,
        () => ({
          outboundApproval: params.github ? ['github'] : undefined
        })
      )
      return { github: bot.outboundApproval?.includes('github') === true }
    }
  })
]
