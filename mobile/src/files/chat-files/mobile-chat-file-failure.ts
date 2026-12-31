import { isChatFileNoOriginalError } from '../../../../src/shared/chat-files/chat-file-edit'
import { errorMessage } from '../../../../src/shared/errors/error-message'

export type MobileChatFileFailure =
  | { state: 'offline' }
  | { state: 'failed'; reason: 'disk' | 'access' | 'original' | 'other' }

/** What went wrong with a request to the chat's computer, as far as its message tells. */
export function mobileChatFileFailure(error: unknown): MobileChatFileFailure {
  const message = errorMessage(error)
  if (
    /offline|disconnect|not connected|timed? ?out|connection (closed|lost|changed)|unreachable/i.test(
      message
    )
  ) {
    return { state: 'offline' }
  }
  return {
    state: 'failed',
    reason: isChatFileNoOriginalError(message)
      ? 'original'
      : /ENOSPC|EDQUOT|disk (space|full)|no space/i.test(message)
        ? 'disk'
        : /EACCES|EPERM|EROFS|permission|access denied|unauthorized|forbidden/i.test(message)
          ? 'access'
          : 'other'
  }
}
