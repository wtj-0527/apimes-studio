// A bot's GitHub write its owner approves first: held on a Needs you item from the bot's own chat.
import type { z } from 'zod'
import type { ConnectorAct } from '../../../../shared/rpc-contract/connectors/connector-params'
import { runtimeHeldActions } from '../../../bots/bot-held-actions-runtime'
import type { RpcContext } from '../core'
import { ConnectorActError } from './connectors/connector-act-error'
import { itemsWriter } from './bots/items/items-caller'

export function holdForApproval(
  context: RpcContext,
  { sessionId, verb, ref, args, why }: z.infer<typeof ConnectorAct>
) {
  let writer: ReturnType<typeof itemsWriter>
  try {
    writer = itemsWriter(sessionId, context)
  } catch {
    throw new ConnectorActError(
      'approval_required',
      "Your owner approves this bot's GitHub writes on an item, so run this from one of its own chats."
    )
  }
  return runtimeHeldActions(context.runtime).hold(writer, { verb, ref, args }, why)
}
