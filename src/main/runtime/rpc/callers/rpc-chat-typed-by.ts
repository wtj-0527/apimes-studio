// A person's message stamp in one chat: `typedByOf`, and in a chat of a bot the owner shares, how his
// teammates read the owner's own messages. Display only: who typed it stays `typedByOf`'s answer.
import type {
  AgentJournalTypedBy,
  AgentJournalTypedByOwner
} from '#shared/agent-session/journal/agent-journal-typed-by'
import { botShareUsable } from '#shared/bots/sharing/bot-team-shares'
import { sanitizeDeviceLabel } from '#shared/remote-runtime/pairing/device-key-proof'
import { botOfSession } from '../../../bots/chats/bot-session-tabs'
import { getOrcaServerSignIn } from '../../../orca-profiles/orca-server-sign-in-slot'
import type { RpcContext } from '../core'
import { typedByOf } from './rpc-caller-typed-by'

export function chatTypedByOf(
  context: RpcContext,
  sessionId: string
): AgentJournalTypedBy | undefined {
  const typedBy = typedByOf(context)
  if (
    !typedBy ||
    typedBy.by === 'agent' ||
    !typedByHostOwner(context, typedBy) ||
    !botOfSession(context.runtime.bots, sessionId)?.shares?.some(
      (share) => share.kind === 'account' && botShareUsable(share)
    )
  ) {
    return typedBy
  }
  const owner = signedInOwner()
  if (!owner) {
    return typedBy
  }
  const computer = sanitizeDeviceLabel(context.runtime.readMachineName(), '')
  const phone = sanitizeDeviceLabel(context.hostOwnerPhone?.name, '')
  return {
    ...typedBy,
    owner: { ...owner, ...(computer ? { computer } : {}), ...(phone ? { phone } : {}) }
  }
}

/** At the host's own window, on a device signed in to its account, or on a phone paired straight to it. */
function typedByHostOwner(
  context: Pick<RpcContext, 'hostOwnerPhone'>,
  typedBy: Exclude<AgentJournalTypedBy, { by: 'agent' }>
): boolean {
  return (
    typedBy.by === 'host' ||
    typedBy.own === true ||
    // A claim that could not be compared may be anyone's.
    (typedBy.accountId === undefined && context.hostOwnerPhone !== undefined)
  )
}

/** The owner by account and display name alone, never email; null while signed out. */
function signedInOwner(): Pick<AgentJournalTypedByOwner, 'accountId' | 'name'> | null {
  const account = getOrcaServerSignIn()?.status()
  if (account?.state !== 'signed-in' || !account.userId) {
    return null
  }
  const name = account.displayName?.trim()
  return { accountId: account.userId, ...(name && !name.includes('@') ? { name } : {}) }
}
