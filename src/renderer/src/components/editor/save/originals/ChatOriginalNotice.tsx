import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditorNoticeBar } from '../../external-changes/EditorNoticeBar'
import {
  startBotFileDownload,
  useBotFileDownloadState
} from '@/components/native-chat/media/files/bot-file-download-store'
import { openLocalDocuments } from '@/components/floating-terminal/workspace/open-document-in-floating-workspace'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { subscribeChatStoreFiles } from '@/lib/files/access/chat-store-file'
import {
  askWhetherChatOriginal,
  hasUnsavedChatOriginalEdits,
  isRemoteChatOriginal
} from './chat-original-copy'

/** What a chat's file needs said above it: its edits aren't saved yet, or why it can't be edited. */
export function ChatOriginalNotice({
  file,
  onSaveCopy
}: {
  file: OpenFile
  onSaveCopy: () => Promise<unknown>
}): React.JSX.Element | null {
  const { worktreeId, filePath, runtimeEnvironmentId, mode, readOnly } = file
  const unsaved = useSyncExternalStore(subscribeChatStoreFiles, () =>
    hasUnsavedChatOriginalEdits(file)
  )
  useEffect(() => {
    if (mode === 'edit' && !readOnly) {
      askWhetherChatOriginal({ worktreeId, filePath, runtimeEnvironmentId })
    }
  }, [worktreeId, filePath, runtimeEnvironmentId, mode, readOnly])
  if (unsaved) {
    return <UnsavedNotice onSaveCopy={onSaveCopy} />
  }
  const environmentId = file.runtimeEnvironmentId?.trim()
  return environmentId && isRemoteChatOriginal(file) ? (
    <RemoteNotice path={file.filePath} environmentId={environmentId} />
  ) : null
}

/** Edits to a chat's file stay in the tab until a copy is saved, which nothing else would say. */
function UnsavedNotice({ onSaveCopy }: { onSaveCopy: () => Promise<unknown> }): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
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

function RemoteNotice({
  path,
  environmentId
}: {
  path: string
  environmentId: string
}): React.JSX.Element {
  const t = useTranslate()
  const [target] = useState<RuntimeClientTarget>({ kind: 'environment', environmentId })
  const download = useBotFileDownloadState(path, target)
  return (
    <EditorNoticeBar
      role="status"
      message={
        download.status === 'failed'
          ? download.reason
          : t(
              'components.editor.chatOriginal.remoteReadOnly',
              'This chat file is on another computer, so it can’t be edited here.'
            )
      }
      actions={
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={download.status === 'running'}
          onClick={() =>
            void startBotFileDownload(path, target).then((savedPath) =>
              openLocalDocuments(
                savedPath ? [{ filePath: savedPath, relativePath: savedPath }] : []
              )
            )
          }
        >
          {t('components.editor.chatOriginal.downloadCopy', 'Download a copy to edit…')}
        </Button>
      }
    />
  )
}
