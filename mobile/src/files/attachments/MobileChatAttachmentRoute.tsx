import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { mobileChatAttachmentPreviewKind } from './mobile-chat-attachment-document-read'
import { attachmentKind } from './attachment-download'
import type { MobileFilePreviewRouteParams } from '../preview/mobile-file-preview-route'
import { MobileChatAttachmentDocumentPreview } from './MobileChatAttachmentDocumentPreview'
import { MobileChatAttachmentFilePreview } from './MobileChatAttachmentFilePreview'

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
  if (kind === 'text' || kind === 'csv') {
    return (
      <MobileChatAttachmentDocumentPreview
        params={params}
        kind={documentKind === 'image' ? 'svg' : 'text'}
      />
    )
  }
  return <MobileChatAttachmentFilePreview params={params} kind={kind} />
}
