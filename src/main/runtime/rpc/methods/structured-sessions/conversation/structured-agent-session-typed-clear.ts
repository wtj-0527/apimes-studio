import { computeAgentSessionPayloadFingerprint } from '#shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { agentSessionConversationCommandFields } from '#shared/agent-session/conversation-context/agent-session-conversation-command'
import { isBareStructuredAgentSessionClearCommand } from '#shared/agent-session/view/structured-agent-session-composer'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import type { StructuredAgentSessionHost } from '../../../../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { RpcContext } from '../../../core'
import { runConversationCommandForClient } from './structured-agent-session-conversation-command'

type SendParams = Parameters<StructuredAgentSessionHost['send']>[1] & {
  targetSelection?: { agent: string }
}

function isTypedClear({ body, targetSelection }: SendParams, agent: string | null): boolean {
  const [block, ...rest] = body.blocks
  return (
    block?.type === 'text' &&
    rest.length === 0 &&
    !body.command &&
    !body.skills?.length &&
    // `/new` means clear only on some agents, so ask for the running one and the picked one.
    [agent, targetSelection?.agent].some(
      (id) => id && isBareStructuredAgentSessionClearCommand(block.text, id)
    )
  )
}

/** Phones send `/clear` as a message while an agent pick is pending or the chat is not loaded yet.
 *  No agent can clear the chat itself, so the host does; null when the message is not a clear. */
export async function clearTypedAsMessage(
  params: SendParams,
  context: RpcContext,
  agent: string | null
): Promise<RpcResultByMethod['agentSession.send'] | null> {
  // Teammates may send to chats they may not clear.
  if (context.callerScope?.kind === 'bot-share' || !isTypedClear(params, agent)) {
    return null
  }
  const { sessionId, clientOperationId } = params.envelope
  const method = 'agentSession.conversationCommand'
  const fields = agentSessionConversationCommandFields('clear')
  const result = await runConversationCommandForClient(
    {
      envelope: {
        ...params.envelope,
        payloadFingerprint: computeAgentSessionPayloadFingerprint({ method, sessionId, fields })
      },
      command: 'clear'
    },
    context
  )
  // A receipt already dispatched makes phones drop the pending `/clear` bubble without an error.
  return result.ok
    ? {
        ...result,
        value: {
          clientMessageId: clientOperationId,
          queued: { messageId: clientOperationId, position: 0, state: 'dispatched' }
        }
      }
    : result
}
