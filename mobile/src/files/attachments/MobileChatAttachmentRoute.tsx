import { mobileChatAttachmentPreviewKind } from './mobile-chat-attachment-document-read'
import { attachmentKind } from './attachment-download'
import type { MobileFilePreviewRouteParams } from '../preview/mobile-file-preview-route'
import { MobileChatAttachmentDocumentPreview } from './MobileChatAttachmentDocumentPreview'
import { MobileChatAttachmentFilePreview } from './MobileChatAttachmentFilePreview'
import { MobileChatAttachmentPreview } from './MobileChatAttachmentPreview'

export function MobileChatAttachmentRoute({ params }: { params: MobileFilePreviewRouteParams }) {
  const path = params.absolutePath ?? ''
  const documentKind = mobileChatAttachmentPreviewKind(path)
  const kind =
    documentKind === 'markdown' || documentKind === 'html' ? documentKind : attachmentKind(path)
  if (kind === 'markdown' || kind === 'html') {
    return <MobileChatAttachmentDocumentPreview params={params} kind={kind} />
  }
  return kind === 'text' || kind === 'csv' ? (
    <MobileChatAttachmentPreview params={params} />
  ) : (
    <MobileChatAttachmentFilePreview params={params} kind={kind} />
  )
}
