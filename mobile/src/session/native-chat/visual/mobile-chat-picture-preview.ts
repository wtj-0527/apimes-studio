import { isChatAttachmentStorePath } from '../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'
import { mobileBotFileSize } from '../../../files/attachments/mobile-bot-file-downloads'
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
  uri: string
  /** Reads the picture itself; absent when `uri` already is it. */
  readOriginal?: (signal: AbortSignal) => Promise<string | null>
}

/** A picture as its tile draws it: a large one from the chat's files comes as a small preview. */
export async function readMobileChatPicture(
  source: MobileNativeChatImageSource,
  path: string,
  revision: number,
  signal: AbortSignal
): Promise<MobileChatPicture | null> {
  const readOriginal = (stop: AbortSignal): Promise<string | null> =>
    readHostChatImage(source, path, stop)
  if (isChatAttachmentStorePath(path)) {
    const bytes = await mobileBotFileSize(source.client, path)
    if (bytes !== null && bytes > ORIGINAL_MAX_BYTES && !signal.aborted) {
      const cover = await mobileChatFileCover(source.client, path, revision).catch(() => null)
      const uri = cover && mobileChatFileCoverUri(cover)
      if (uri) {
        return { uri, readOriginal }
      }
    }
  }
  const uri = await readOriginal(signal)
  return uri === null ? null : { uri }
}
