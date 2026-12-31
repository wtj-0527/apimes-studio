import { mobileChatFileRevision } from '../../../files/chat-files/mobile-chat-file-edits'

/** Names the version of a chat file that was edited, so the shell never takes an earlier copy for it.
 *  A shell from before versions refuses that, and `older` asks it without. */
export async function withChatFileVersion<Params extends object, Result>(
  params: Params,
  send: (params: Params) => Promise<Result>,
  older: (params: Params) => Promise<Result> = send
): Promise<Result> {
  const revision =
    'attachmentPath' in params && typeof params.attachmentPath === 'string'
      ? mobileChatFileRevision(params.attachmentPath)
      : 0
  if (revision === 0) {
    return send(params)
  }
  try {
    return await send({ ...params, revision })
  } catch (error) {
    if (error instanceof Error && 'reason' in error && error.reason === 'native_verb_params') {
      return older(params)
    }
    throw error
  }
}
