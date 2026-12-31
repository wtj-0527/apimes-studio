import { Check, CloudOff, LoaderCircle } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { useChatFileWords } from '@/components/native-chat/media/files/versions/chat-file-edits'
import { useTranslate } from '@/i18n/use-translate'
import { useChatFileSaveStatus } from '@/lib/files/access/chat-file-save-status'
import { savesIntoChat, subscribeChatStoreFiles } from '@/lib/files/access/chat-store-file'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { chatFileWriterName } from '#shared/native-chat/chat-files/chat-file-words'

/** Whether this tab's edits go into the chat; it can turn true once the chat's computer answers. */
export function useSavesIntoChat(file: OpenFile): boolean {
  return useSyncExternalStore(
    subscribeChatStoreFiles,
    () => file.mode === 'edit' && !file.readOnly && savesIntoChat(file) === true
  )
}

/** The header's words for where the tab's edits are. */
export function ChatFileSaveLabel({ file }: { file: OpenFile }): React.JSX.Element | null {
  const t = useTranslate()
  const status = useChatFileSaveStatus(file)
  const words = useChatFileWords()
  const stuck =
    status !== null && status.state !== 'saving' && status.state !== 'saved' && file.isDirty
  const merger =
    status?.state === 'saved' && status.merged ? chatFileWriterName(status.merged, words) : null
  const [Icon, label] = stuck
    ? [CloudOff, t('components.editor.chatOriginal.notSaved', 'Not saved')]
    : file.isDirty || status?.state === 'saving'
      ? [LoaderCircle, t('components.editor.chatOriginal.saving', 'Saving…')]
      : merger && 'name' in merger
        ? [
            Check,
            t('components.editor.chatOriginal.merged', 'Merged with {{name}}’s changes', {
              name: merger.name
            })
          ]
        : status?.state === 'saved'
          ? [Check, t('components.editor.chatOriginal.saved', 'Saved to chat')]
          : [null, '']
  return (
    <span
      role="status"
      aria-live="polite"
      // In a narrow pane the words give way to the file's name.
      title={label}
      className="flex min-w-3.5 shrink-[99] items-center gap-1 text-xs text-muted-foreground"
    >
      {Icon ? <Icon aria-hidden className="size-3.5 shrink-0" /> : null}
      <span className="truncate">{label}</span>
    </span>
  )
}
