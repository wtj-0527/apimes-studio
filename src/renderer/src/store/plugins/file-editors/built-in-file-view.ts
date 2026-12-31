import { nativeChatAttachmentPreviewKind } from '#shared/native-chat/attachments/native-chat-attachment-preview-kind'

const OFFICE_FILE = /\.(?:doc[xm]?|xls[xm]?|ppt[xm]?|ppsx|potx)$/i

export function isOfficeFile(filePath: string): boolean {
  return OFFICE_FILE.test(filePath)
}

export function hasBuiltInFileView(filePath: string): boolean {
  return (
    !isOfficeFile(filePath) &&
    !/\.apk$/i.test(filePath) &&
    nativeChatAttachmentPreviewKind(filePath) !== 'none'
  )
}

export function opensAsText(filePath: string): boolean {
  return hasBuiltInFileView(filePath) && nativeChatAttachmentPreviewKind(filePath) === 'text'
}

/** Pictures, PDFs and media: the app shows them itself, so a plugin takes over only when picked. */
export function prefersBuiltInFileView(filePath: string): boolean {
  return hasBuiltInFileView(filePath) && !opensAsText(filePath)
}
