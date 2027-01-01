import { useEffect, useState, useSyncExternalStore } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { TransferLine } from '@/components/transfer-progress/TransferLine'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditorNoticeBar } from '../../external-changes/EditorNoticeBar'
import {
  startBotFileDownload,
  useBotFileDownloadState
} from '@/components/native-chat/media/files/bot-file-download-store'
import { openLocalDocuments } from '@/components/floating-terminal/workspace/open-document-in-floating-workspace'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { chatFileNoOriginalWords } from '@/components/native-chat/media/files/versions/chat-file-no-original'
import { ChatFileNotice } from '../chat-files/ChatFileNotice'
import { useSavesIntoChat } from '../chat-files/ChatFileSaveLabel'
import {
  chatFileRefusal,
  savesIntoChat,
  subscribeChatStoreFiles
} from '@/lib/files/access/chat-store-file'
import {
  askWhetherChatOriginal,
  hasUnsavedChatOriginalEdits,
  isRemoteChatOriginal
} from './chat-original-copy'

/** What a chat's file needs said above it: its edits aren't saved yet, or why it can't be edited. */
export function ChatOriginalNotice({
  file,
  reloadContent,
  onSaveCopy
}: {
  file: OpenFile
  reloadContent: (file: OpenFile) => void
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
  const intoChat = useSavesIntoChat(file)
  const remote = isRemoteChatOriginal(file)
  const refusal = useSyncExternalStore(subscribeChatStoreFiles, () => {
    const saves = remote && savesIntoChat(file)
    // Its tab opened to be read while its computer couldn't say.
    return saves ? 'unchecked' : chatFileRefusal(file)
  })
  if (intoChat) {
    return <ChatFileNotice file={file} reloadContent={reloadContent} />
  }
  if (unsaved) {
    return <UnsavedNotice noOriginal={refusal === 'original'} onSaveCopy={onSaveCopy} />
  }
  const environmentId = file.runtimeEnvironmentId?.trim()
  return environmentId && remote && refusal ? (
    <RemoteNotice path={file.filePath} environmentId={environmentId} refusal={refusal} />
  ) : null
}

/** Edits to a chat's file stay in the tab until a copy is saved, which nothing else would say. */
function UnsavedNotice({
  noOriginal,
  onSaveCopy
}: {
  noOriginal: boolean
  onSaveCopy: () => Promise<unknown>
}): React.JSX.Element {
  const t = useTranslate()
  const [saving, setSaving] = useState(false)
  return (
    <EditorNoticeBar
      role="status"
      message={
        noOriginal
          ? chatFileNoOriginalWords(t)
          : t(
              'components.editor.chatOriginal.savesCopy',
              'Your changes aren’t saved yet. Save them as a copy.'
            )
      }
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

/** Why a chat's file on another computer is only shown here; nothing while its edits would be taken. */
export function ChatFileReadOnlyNotice({
  path,
  environmentId
}: {
  path: string
  environmentId: string
}): React.JSX.Element | null {
  const refusal = useSyncExternalStore(subscribeChatStoreFiles, () => {
    const file = { filePath: path, runtimeEnvironmentId: environmentId }
    return savesIntoChat(file) ? null : chatFileRefusal(file)
  })
  // A browser can't open a copy it saved.
  return refusal && !isWebClientLocation() ? (
    <RemoteNotice path={path} environmentId={environmentId} refusal={refusal} />
  ) : null
}

function RemoteNotice({
  path,
  environmentId,
  refusal
}: {
  path: string
  environmentId: string
  refusal: NonNullable<ReturnType<typeof chatFileRefusal>>
}): React.JSX.Element {
  const t = useTranslate()
  const [target] = useState<RuntimeClientTarget>({ kind: 'environment', environmentId })
  const download = useBotFileDownloadState(path, target)
  const computer = useAppStoreKey(
    'runtimeEnvironments',
    (environments) => environments.find(({ id }) => id === environmentId)?.name
  )
  return (
    <EditorNoticeBar
      role="status"
      message={
        download.status === 'failed'
          ? download.reason
          : refusal === 'original'
            ? chatFileNoOriginalWords(t)
            : refusal === 'unchecked'
              ? t(
                  'components.editor.chatOriginal.unchecked',
                  'Couldn’t check whether this file can be edited when it opened. Reopen it to edit here.'
                )
              : t(
                  'components.editor.chatOriginal.updateHost',
                  'Update APIMes Studio on “{{computer}}” to edit here.',
                  {
                    computer:
                      computer ??
                      t('components.native-chat.typedBy.anotherComputer', 'another computer')
                  }
                )
      }
      actions={
        <>
          {download.status === 'running' && (download.total > 0 || download.bytes > 0) ? (
            <TransferLine bytes={download.bytes} total={download.total} className="text-xs" />
          ) : null}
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
        </>
      }
    />
  )
}
