import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditorNoticeBar } from '../../external-changes/EditorNoticeBar'
import { hasUnsavedChatOriginalEdits } from './chat-original-copy'

/** Edits to a chat's file stay in the tab until a copy is saved, which nothing else would say. */
export function UnsavedChatOriginalNotice({
  file,
  onSaveCopy
}: {
  file: OpenFile
  onSaveCopy: () => Promise<unknown>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  if (!hasUnsavedChatOriginalEdits(file)) {
    return null
  }
  return (
    <EditorNoticeBar
      role="status"
      message={t(
        'components.editor.chatOriginal.unsaved',
        'Your changes aren’t saved yet, and the file in the chat won’t change.'
      )}
      actions={
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={saving}
          onClick={() => {
            setSaving(true)
            void onSaveCopy().finally(() => setSaving(false))
          }}
        >
          {t('components.editor.chatOriginal.saveCopy', 'Save a copy…')}
        </Button>
      }
    />
  )
}
