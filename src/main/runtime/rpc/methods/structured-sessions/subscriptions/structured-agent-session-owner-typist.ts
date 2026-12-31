// A teammate reads the owner's messages in a chat they share under his name. The journal says only
// where each was typed, so his name is added to the copy they are sent, never to what is saved:
// an older build refuses a chat holding a key it doesn't declare.
import type {
  AgentJournalTypedBy,
  AgentJournalTypedByOwner
} from '#shared/agent-session/journal/agent-journal-typed-by'
import type { AgentJournalItemBody } from '#shared/agent-session/journal/agent-session-journal-types'
import type { ChatFileWriter } from '#shared/chat-files/chat-file-edit'
import { chatFileEditFrameFor, chatFileEditOf } from '#shared/chat-files/chat-file-edit'
import { botAccountDisplayName } from '#shared/bots/chats/bot-home-of'
import { sanitizeDeviceLabel } from '#shared/remote-runtime/pairing/device-key-proof'
import { actingShareScopeOf } from '../../../../../bots/team-share/teammate-view-caller'
import { getOrcaServerSignIn } from '../../../../../orca-profiles/orca-server-sign-in-slot'
import type { RpcContext } from '../../../core'

type Reader = Pick<RpcContext, 'runtime' | 'callerScope'>
type Named = <T extends AgentJournalItemBody>(body: T) => T

type WriterNaming = (by: ChatFileWriter) => ChatFileWriter

/** Names the owner on what he wrote, for this reader; null for anyone but a teammate. */
export function ownerWriterNaming(ctx: Reader): WriterNaming | null {
  const account = actingShareScopeOf(ctx.callerScope) ? getOrcaServerSignIn()?.status() : null
  if (account?.state !== 'signed-in' || !account.userId) {
    return null
  }
  const name = botAccountDisplayName(account)
  const owner = { accountId: account.userId, ...(name ? { name } : {}) }
  return (by) => {
    const from = by.by === 'sent' || by.by === 'outside' ? null : typedFrom(by, owner, ctx)
    return from ? { ...by, owner: { ...owner, ...from } } : by
  }
}

/** The same on a message, and on the row an edit of a chat's file leaves. */
export function ownerTypistNaming(ctx: Reader): Named | null {
  const naming = ownerWriterNaming(ctx)
  if (!naming) {
    return null
  }
  return (body) => {
    if (body.kind === 'message' && body.typedBy) {
      const by = naming(body.typedBy)
      return by === body.typedBy ? body : { ...body, typedBy: by }
    }
    const edit = body.kind === 'status' ? chatFileEditOf(body) : null
    if (!edit || body.kind !== 'status') {
      return body
    }
    const providerFrame = chatFileEditFrameFor(body, edit, naming(edit.by))
    return { ...body, providerFrame }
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
