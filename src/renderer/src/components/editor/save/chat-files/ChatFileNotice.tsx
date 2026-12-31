import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useChatFileWords } from '@/components/native-chat/media/files/versions/chat-file-edits'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  useChatFileSaveStatus,
  type ChatFileSaveStatus
} from '@/lib/files/access/chat-file-save-status'
import { useAppStoreEntry } from '@/store/use-app-store-keys'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  chatFileWriterName,
  type ChatFileWords
} from '#shared/native-chat/chat-files/chat-file-words'
import { EditorNoticeBar } from '../../external-changes/EditorNoticeBar'
import { ExternalFileChangeCompareDialog } from '../../external-changes/ExternalFileChangeCompareDialog'
import {
  retryChatFileSave,
  saveMineInChat,
  saveTabAs,
  takeLatestFromChat
} from './chat-file-resolutions'

type StuckStatus = Exclude<ChatFileSaveStatus, { state: 'saving' | 'saved' }>

/** Why the tab's edits aren't in the chat yet, and what the person can do. */
export function ChatFileNotice({
  file,
  reloadContent
}: {
  file: OpenFile
  reloadContent: (file: OpenFile) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const words = useChatFileWords()
  const status = useChatFileSaveStatus(file)
  const draft = useAppStoreEntry('editorDrafts', file.id)
  const [busy, setBusy] = useState(false)
  const [comparing, setComparing] = useState(false)
  if (!status || status.state === 'saving' || status.state === 'saved' || !file.isDirty) {
    return null
  }
  const unrestorable = status.state === 'deleted' && status.unrestorable === true
  const run = (work: () => Promise<void>) => (): void => {
    setBusy(true)
    void work().finally(() => setBusy(false))
  }
  const useLatest = run(() => takeLatestFromChat(file, reloadContent))
  const useMine = run(() => saveMineInChat(file))
  const latestLabel = t('components.editor.chatOriginal.useLatest', 'Use latest')
  const mineLabel = t('components.editor.chatOriginal.useMine', 'Use mine')
  const saveAs = {
    label: t('components.native-chat.botFile.saveAs', 'Save as…'),
    onClick: run(() => saveTabAs(file))
  }
  const actions = {
    offline: [saveAs],
    failed: [
      {
        label: t('components.editor.chatOriginal.retry', 'Try again'),
        onClick: run(() => retryChatFileSave(file))
      },
      saveAs
    ],
    conflict: [
      ...(draft === undefined
        ? []
        : [
            {
              label: t('components.editor.chatOriginal.compare', 'Compare'),
              onClick: () => setComparing(true)
            }
          ]),
      { label: latestLabel, onClick: useLatest },
      { label: mineLabel, onClick: useMine }
    ],
    deleted: [
      ...(unrestorable
        ? []
        : [
            {
              label: t('components.editor.chatOriginal.restoreFile', 'Restore file'),
              onClick: useMine
            }
          ]),
      saveAs
    ]
  }[status.state]
  return (
    <EditorNoticeBar
      role={status.state === 'offline' ? 'status' : 'alert'}
      message={noticeWords(status, t, words)}
      actions={actions.map(({ label, onClick }) => (
        <Button
          key={label}
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={onClick}
        >
          {label}
        </Button>
      ))}
    >
      {comparing && draft !== undefined ? (
        <ExternalFileChangeCompareDialog
          file={file}
          currentContent={draft}
          open
          onOpenChange={setComparing}
          onReload={useLatest}
          onKeepEdits={useMine}
          chat={{ latest: latestLabel, mine: mineLabel }}
        />
      ) : null}
    </EditorNoticeBar>
  )
}

function noticeWords(status: StuckStatus, t: Translate, words: ChatFileWords): string {
  switch (status.state) {
    case 'offline':
      return t(
        'components.editor.chatOriginal.offline',
        'You’re offline. Your changes are kept on this computer and will save when you reconnect.'
      )
    case 'deleted':
      return status.unrestorable
        ? t(
            'components.editor.chatOriginal.unrestorable',
            'The file in this chat was deleted, and the disk it was on can’t put it back safely. Your changes are still here. Save them as a copy.'
          )
        : t(
            'components.editor.chatOriginal.deleted',
            'The file in this chat was deleted. Your changes are still here.'
          )
    case 'conflict': {
      const who = chatFileWriterName(status.by, words)
      return who && 'name' in who
        ? t(
            'components.editor.chatOriginal.conflict',
            '{{name}} also edited this file, and some changes overlap with yours.',
            { name: who.name }
          )
        : t(
            'components.editor.chatOriginal.conflictUnknown',
            'This file was changed elsewhere, and some changes overlap with yours.'
          )
    }
    case 'failed':
      return status.reason === 'disk'
        ? t('components.editor.chatOriginal.failedDisk', 'Couldn’t save: the disk is full.')
        : status.reason === 'access'
          ? t(
              'components.editor.chatOriginal.failedAccess',
              'Couldn’t save: no permission to write.'
            )
          : t('components.editor.chatOriginal.failed', 'Couldn’t save.')
  }
}
