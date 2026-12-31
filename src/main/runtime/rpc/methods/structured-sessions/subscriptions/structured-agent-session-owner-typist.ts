// A teammate reads the owner's messages in a chat they share under his name. The journal says only
// where each was typed, so his name is added to the copy they are sent, never to what is saved:
// an older build refuses a chat holding a key it doesn't declare.
import type {
  AgentJournalTypedBy,
  AgentJournalTypedByOwner
} from '#shared/agent-session/journal/agent-journal-typed-by'
import type { AgentJournalItemBody } from '#shared/agent-session/journal/agent-session-journal-types'
import { botAccountDisplayName } from '#shared/bots/chats/bot-home-of'
import { sanitizeDeviceLabel } from '#shared/remote-runtime/pairing/device-key-proof'
import { actingShareScopeOf } from '../../../../../bots/team-share/teammate-view-caller'
import { getOrcaServerSignIn } from '../../../../../orca-profiles/orca-server-sign-in-slot'
import type { RpcContext } from '../../../core'

type Reader = Pick<RpcContext, 'runtime' | 'callerScope'>
type Named = <T extends AgentJournalItemBody>(body: T) => T

/** Names the owner on a message body for this reader; null for anyone but a teammate. */
export function ownerTypistNaming(ctx: Reader): Named | null {
  const account = actingShareScopeOf(ctx.callerScope) ? getOrcaServerSignIn()?.status() : null
  if (account?.state !== 'signed-in' || !account.userId) {
    return null
  }
  const name = botAccountDisplayName(account)
  const owner = { accountId: account.userId, ...(name ? { name } : {}) }
  return (body) => {
    const from =
      body.kind === 'message' && body.typedBy ? typedFrom(body.typedBy, owner, ctx) : null
    return from && body.kind === 'message'
      ? { ...body, typedBy: { ...body.typedBy, owner: { ...owner, ...from } } }
      : body
  }
}

/** Which computer or phone of the owner's it was typed on; null when it isn't known to be his. */
function typedFrom(
  typedBy: AgentJournalTypedBy,
  owner: { accountId: string },
  { runtime }: Reader
): Pick<AgentJournalTypedByOwner, 'computer' | 'phone'> | null {
  if (typedBy.by === 'agent') {
    return null
  }
  if (typedBy.by === 'device' && typedBy.own === true) {
    // One sent under another account keeps the name it was sent with.
    return typedBy.accountId === undefined || typedBy.accountId === owner.accountId ? {} : null
  }
  const phone =
    typedBy.by === 'device' && typedBy.accountId === undefined && typedBy.own === undefined
      ? runtime.parts.host.botShareDevices?.ownerPhoneName(typedBy.deviceId)
      : undefined
  if (typedBy.by === 'device' && !phone) {
    return null
  }
  const computer = sanitizeDeviceLabel(runtime.parts.host.readMachineName(), '')
  return { ...(computer ? { computer } : {}), ...(phone ? { phone } : {}) }
}
