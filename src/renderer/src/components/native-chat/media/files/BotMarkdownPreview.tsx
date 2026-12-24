import { Suspense, useEffect, useState } from 'react'
import { MarkdownPreview } from '@/components/editor/editor-lazy-views'
import { MarkdownPreviewSizeGate } from '@/components/editor/markdown-preview/render-tree/MarkdownPreviewSizeGate'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { AttachmentTextSource } from '../../../../../../shared/attachment-text/attachment-text-source'
import { chatFileBaseName } from '../../../../../../shared/native-chat/attachments/chat-file-name'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { createChatAttachmentReader } from '../text/native-chat-text-attachment-read'
import { formatAttachmentPreviewError } from '../text/native-chat-text-attachment-error'

export function BotMarkdownPreview({
  path,
  target,
  onClose
}: {
  path: string
  target: RuntimeClientTarget | null
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [content, setContent] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const source = new AttachmentTextSource(path, createChatAttachmentReader(target))
    void source
      .copyText()
      .then((text) => {
        if (!source.disposed) {
          source.assertCurrent()
          setContent(text)
        }
      })
      .catch((cause: unknown) => {
        if (source.disposed) {
          return
        }
        const message =
          cause instanceof Error ? cause.message : 'Unable to open attachment. Try again.'
        setError(
          message === 'This file is too large to copy. Save it instead.'
            ? 'This file is too large to preview.'
            : message
        )
      })
    return () => source.dispose()
  }, [path, target])
  const loading = (
    <p className="text-sm text-muted-foreground">{t('apimes.apimes.loading', 'Loading…')}</p>
  )
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        surface="panel"
        aria-describedby={undefined}
        className="flex h-[88vh] min-h-0 w-[calc(100vw-2rem)] max-w-6xl flex-col overflow-hidden sm:max-w-6xl"
      >
        <DialogTitle>
          <span className="flex items-center gap-2 pr-6">
            <span className="truncate">{chatFileBaseName(path)}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {t('components.native-chat.botFile.readOnly', 'Read-only attachment')}
            </span>
          </span>
        </DialogTitle>
        <div className="min-h-0 flex-1">
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {formatAttachmentPreviewError(error, t)}
            </p>
          ) : content === null ? (
            loading
          ) : (
            <Suspense fallback={loading}>
              <MarkdownPreviewSizeGate content={content}>
                <MarkdownPreview
                  attachmentOnly
                  content={content}
                  filePath={chatFileBaseName(path)}
                  scrollCacheKey={JSON.stringify([path, target])}
                  sourceRuntimeEnvironmentId={
                    target?.kind === 'environment' ? target.environmentId : null
                  }
                />
              </MarkdownPreviewSizeGate>
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
