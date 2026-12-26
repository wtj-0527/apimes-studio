import { useCallback } from 'react'
import { useFocusEffect } from 'expo-router'
import { onPageAppInactive } from '../../mobile-web-shell/bridge/page-lifecycle/bridge-app-inactive'
import { AppState } from 'react-native'
import { useWorkspaceRouteHandoff } from '../../navigation/workspace-route-handoff'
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
  const router = useWorkspaceRouteHandoff()
  useFocusEffect(
    useCallback(() => {
      if (kind !== 'audio' && kind !== 'video') {
        return
      }
      let closed = false
      const close = () => {
        if (!closed) {
          closed = true
          router.back()
        }
      }
      const unsubscribe = onPageAppInactive(close)
      const subscription = AppState.addEventListener('change', (next) => {
        if (next === 'background') {
          close()
        }
      })
      return () => {
        unsubscribe()
        subscription.remove()
      }
    }, [kind, router])
  )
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
