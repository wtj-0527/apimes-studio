import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { detectMobileFileLanguage } from '../session-documents/mobile-file-language'
import { mobileChatAttachmentPreviewKind } from './mobile-chat-attachment-document-read'
import { attachmentKind } from './attachment-download'
import type { MobileFilePreviewRouteParams } from '../preview/mobile-file-preview-route'
import { MobileChatAttachmentDocumentPreview } from './MobileChatAttachmentDocumentPreview'
import { MobileChatAttachmentFilePreview } from './MobileChatAttachmentFilePreview'
import { MobileChatAttachmentPreview } from './MobileChatAttachmentPreview'

export function MobileChatAttachmentRoute({ params }: { params: MobileFilePreviewRouteParams }) {
  const path = params.absolutePath ?? ''
  const documentKind = mobileChatAttachmentPreviewKind(path)
  const kind = attachmentKind(path)
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, [])
  )
  // Hidden stack routes stay mounted. Release the player and its range reader on navigation.
  if (!focused && (kind === 'audio' || kind === 'video')) {
    return null
  }
  if (documentKind === 'markdown' || documentKind === 'html') {
    return <MobileChatAttachmentDocumentPreview params={params} kind={documentKind} />
  }
  if (
    kind === 'text' &&
    (documentKind === 'image' || detectMobileFileLanguage(path) !== 'plaintext')
  ) {
    return (
      <MobileChatAttachmentDocumentPreview
        params={params}
        kind={documentKind === 'image' ? 'svg' : 'text'}
      />
    )
  }
  return kind === 'text' || kind === 'csv' ? (
    <MobileChatAttachmentPreview params={params} />
  ) : (
    <MobileChatAttachmentFilePreview params={params} kind={kind} />
  )
}
