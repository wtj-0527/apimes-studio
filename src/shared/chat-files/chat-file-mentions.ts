const UPLOAD = /agent-session-attachments[\\/]([^\\/]+)[\\/][^\\/]+$/

/** Whether any of a chat's messages names a file it stores. Upload ids are unique, and written the same
 *  way in every form a path takes. */
export function chatMentionsFile(messages: readonly unknown[], path: string): boolean {
  const uploadId = UPLOAD.exec(path)?.[1]
  return (
    uploadId !== undefined &&
    messages.some((message) => (JSON.stringify(message) ?? '').includes(uploadId))
  )
}
