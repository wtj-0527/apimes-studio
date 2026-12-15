import type { MobileNativeChatStructuredComposer } from '../commands/mobile-native-chat-structured-composer'
import type { PendingNativeChatImage } from './mobile-native-chat-image-attachment'
import { MobileNativeChatComposerAttachments } from './MobileNativeChatComposerAttachments'

const NO_FILES: MobileNativeChatStructuredComposer['files'] = []

/** The chat composer's chips: picked images and files, and why the last file pick added nothing. */
export function MobileNativeChatComposerChips({
  structured,
  images,
  locked,
  onRemoveImage
}: {
  structured: MobileNativeChatStructuredComposer | null | undefined
  images: readonly PendingNativeChatImage[]
  /** An edit that can no longer change what it carries. */
  locked: boolean
  onRemoveImage?: (id: string) => void
}): React.JSX.Element | null {
  return (
    <MobileNativeChatComposerAttachments
      images={images}
      files={structured?.files ?? NO_FILES}
      onRemoveImage={locked ? undefined : onRemoveImage}
      onRemoveFile={locked ? undefined : structured?.onRemoveFile}
      notice={structured?.fileNotice}
      onDismissNotice={structured?.onDismissFileNotice}
    />
  )
}
