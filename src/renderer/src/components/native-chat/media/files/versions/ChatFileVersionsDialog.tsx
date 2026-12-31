import { errorMessage } from '#shared/errors/error-message'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { chatFileNoOriginalWords } from './chat-file-no-original'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import { basename } from '@/lib/path'
import {
  chatFileEraOf,
  listChatFileVersions,
  readChatFileVersion,
  restoreChatFileVersion
} from '@/runtime/files/chat-files/chat-file-client'
import {
  chatFileUntouchedBy,
  newChatFileAttempts,
  sendChatFileAttempt
} from '#shared/chat-files/chat-file-attempt'
import {
  isChatFileNoOriginalError,
  isChatFileNotRestorableError,
  type ChatFileSettledResult,
  type ChatFileVersion
} from '#shared/chat-files/chat-file-edit'
import { chatFileVersionWords } from '#shared/native-chat/chat-files/chat-file-words'
import type { RuntimeClientTarget } from '#shared/remote-runtime/host-catalog/runtime-client-target'
import { formatAttachmentPreviewError } from '../../text/native-chat-text-attachment-error'
import { NativeChatTextAttachmentPreview } from '../../text/NativeChatTextAttachmentPreview'
import { attachmentSaveChunks, saveNativeChatAttachment } from '../native-chat-attachment-save'
import { useChatFileWords } from './chat-file-edits'

type Listed =
  | { status: 'loading' }
  | { status: 'ready'; versions: ChatFileVersion[] }
  | { status: 'failed'; reason: string }

const reasonOf = (error: unknown): string => formatAttachmentPreviewError(errorMessage(error))

/** Every text the chat's file has held, to look at or put back. */
export function ChatFileVersionsDialog({
  path,
  target,
  onClose
}: {
  path: string
  target: RuntimeClientTarget
  onClose: () => void
}): React.JSX.Element {
  const words = useChatFileWords()
  const { t } = words
  const [listed, setListed] = useState<Listed>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [viewed, setViewed] = useState<string | null>(null)
  const [attempts] = useState(newChatFileAttempts)
  const load = useCallback(
    () =>
      listChatFileVersions(target, path).then(
        (versions) => setListed({ status: 'ready', versions }),
        (error: unknown) => setListed({ status: 'failed', reason: reasonOf(error) })
      ),
    [path, target]
  )
  useEffect(() => {
    void load()
  }, [load])

  const run = (work: () => Promise<void>): void => {
    setBusy(true)
    void work()
      .catch(async (error: unknown) => {
        if (isChatFileNoOriginalError(errorMessage(error))) {
          // The empty list then says why.
          await load()
        } else {
          toast.error(
            isChatFileNotRestorableError(errorMessage(error))
              ? t(
                  'components.native-chat.botFile.unrestorable',
                  'The disk this chat’s files are on can’t put a deleted file back safely, so nothing changed. Its versions are still here.'
                )
              : reasonOf(error)
          )
        }
      })
      .finally(() => setBusy(false))
  }
  const view = (version: ChatFileVersion): void =>
    run(async () => {
      const bytes = await readChatFileVersion(target, path, version.revision)
      const text = textOf(bytes)
      if (text === null) {
        // Nothing here can show it, so it is saved for the app that can.
        await saveNativeChatAttachment(basename(path), attachmentSaveChunks(bytes))
      } else {
        setViewed(text)
      }
    })
  const restore = (version: ChatFileVersion, newest: ChatFileVersion | undefined): void =>
    run(async () => {
      const restored = await sendChatFileAttempt<ChatFileSettledResult>(
        attempts,
        (attempt) =>
          restoreChatFileVersion(
            target,
            path,
            version.revision,
            attempt,
            newest?.current ? { revision: newest.revision } : undefined
          ),
        { untouched: chatFileUntouchedBy, era: chatFileEraOf(target, path) }
      )
      await load()
      if (restored.status === 'saved') {
        toast.success(
          t(
            'components.native-chat.botFile.restored',
            'Restored. You can undo this in version history.'
          )
        )
      } else {
        toast.error(
          t(
            'components.native-chat.botFile.changedMeanwhile',
            'Someone just changed this file. Check the new version first.'
          )
        )
      }
    })

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="flex max-h-[min(36rem,calc(100vh-2rem))] flex-col sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('components.native-chat.botFile.versions', 'Version history')}
            </DialogTitle>
            <DialogDescription className="wrap-break-word">{basename(path)}</DialogDescription>
          </DialogHeader>
          {listed.status === 'loading' ? (
            <div className="flex justify-center py-6">
              <LoadingSpinner />
            </div>
          ) : listed.status === 'failed' ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-sm">
              <p className="min-w-0">{listed.reason}</p>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                {t('common.retry', 'Retry')}
              </Button>
            </div>
          ) : listed.versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{chatFileNoOriginalWords(t)}</p>
          ) : (
            <ul className="scrollbar-sleek -mx-2 min-h-0 overflow-y-auto">
              {listed.versions.map((version) => {
                const { title, detail } = chatFileVersionWords(version, words)
                return (
                  <li
                    key={version.revision}
                    data-current={version.current}
                    className={cn(
                      'flex min-h-12 items-center gap-1 rounded-md px-2 py-1.5',
                      version.current && 'bg-accent'
                    )}
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{title}</span>
                      <span className="truncate text-xs text-muted-foreground">{detail}</span>
                    </span>
                    {version.current ? null : (
                      <>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          aria-label={`${t('components.native-chat.botFile.view', 'View')}: ${title}, ${detail}`}
                          onClick={() => view(version)}
                        >
                          {t('components.native-chat.botFile.view', 'View')}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          aria-label={`${t('components.native-chat.botFile.restore', 'Restore')}: ${title}, ${detail}`}
                          onClick={() => restore(version, listed.versions[0])}
                        >
                          {t('components.native-chat.botFile.restore', 'Restore')}
                        </Button>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      {viewed === null ? null : (
        <NativeChatTextAttachmentPreview
          path={path}
          text={viewed}
          textName={basename(path)}
          target={target}
          onClose={() => setViewed(null)}
        />
      )}
    </>
  )
}

function textOf(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\0') ? null : text
  } catch {
    return null
  }
}
