import { isChatAttachmentStorePath } from '../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'
import { CHAT_FILE_COVER_CAPABILITY } from '../../../../../src/shared/agent-session/capabilities/chat-file-capabilities'
import { mobileBotFileSize } from '../../../files/attachments/mobile-bot-file-downloads'
import { hostOffersChatFiles } from '../../../files/chat-files/mobile-chat-file-client'
import {
  mobileChatFileCover,
  mobileChatFileCoverUri
} from '../../../files/chat-files/use-mobile-chat-file-cover'
import {
  readHostChatImage,
  type MobileNativeChatImageSource
} from './mobile-native-chat-image-preview'

/** A picture this small is drawn as it is. */
const ORIGINAL_MAX_BYTES = 512 * 1024

export type MobileChatPicture = {
  /** Null where only the picture itself could be shown, which is read once it is opened. */
  uri: string | null
  /** Reads the picture itself; absent when `uri` already is it. */
  readOriginal?: (signal: AbortSignal) => Promise<string | null>
}

/** A picture as its tile draws it. One of the chat's files is read whole only when known to be small;
 *  else it comes as its host's small preview, or waits to be opened. Null when it couldn't be read. */
export async function readMobileChatPicture(
  source: MobileNativeChatImageSource,
  path: string,
  revision: number,
  signal: AbortSignal
): Promise<MobileChatPicture | null> {
  const readOriginal = (stop: AbortSignal): Promise<string | null> =>
    readHostChatImage(source, path, stop)
  if (isChatAttachmentStorePath(path)) {
    try {
      if (!(await hostOffersChatFiles(source.client, CHAT_FILE_COVER_CAPABILITY))) {
        return { uri: null, readOriginal }
      }
      const bytes = await mobileBotFileSize(source.client, path)
      if (bytes === null || bytes > ORIGINAL_MAX_BYTES) {
        const cover = await mobileChatFileCover(source.client, path, revision, signal)
        return { uri: mobileChatFileCoverUri(cover) ?? null, readOriginal }
      }
    } catch {
      return null
    }
  }
  const uri = await readOriginal(signal)
  return uri === null ? null : { uri }
}
