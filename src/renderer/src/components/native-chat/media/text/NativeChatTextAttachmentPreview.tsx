import { useMemo, useRef, useState, useEffect, useCallback, lazy, Suspense } from 'react'
import { Button } from '@/components/ui/button'
import { ImagePreviewEscapeContext } from '@/components/ui/image-preview-escape-context'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { saveNativeChatAttachment } from '../files/native-chat-attachment-save'
import { NativeChatAttachmentPreviewHeader } from '../files/NativeChatAttachmentPreviewHeader'
import { useNativeChatAttachmentPreviewActions } from '../files/use-native-chat-attachment-preview-actions'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { cn } from '@/lib/class-names'
import { copyClipboardText } from '@/lib/clipboard/copy-clipboard-text'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { createAttachmentTextPreviewHook } from '../../../../../../shared/attachment-text/use-attachment-text-preview'
import {
  ATTACHMENT_TEXT_COPY_MAX_BYTES,
  type AttachmentTextSource
} from '../../../../../../shared/attachment-text/attachment-text-source'
import { NativeChatHtmlViewToggle } from '../../markdown/code/NativeChatHtmlPreview'
import { ChatFileReadOnlyNotice } from '@/components/editor/save/originals/ChatOriginalNotice'
import { isHtmlFilePath } from '#shared/file-links/html-file-url'
import { NativeChatHtmlPage } from './NativeChatHtmlPage'
import { AttachmentTextScrollView } from './AttachmentTextScrollView'
import { formatAttachmentPreviewError } from './native-chat-text-attachment-error'
import { createChatAttachmentReader } from './native-chat-text-attachment-read'
import { useWholeAttachmentText } from './use-whole-attachment-text'
import { chatTextAttachmentName } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'

const Markdown = lazy(() => import('@/components/comment-markdown/CommentMarkdown'))
const Diagram = lazy(() => import('@/components/comment-markdown/CommentMermaidBlock'))
const Highlight = lazy(async () => ({
  default: (await import('../../markdown/code/NativeChatHighlightedCode')).NativeChatHighlightedCode
}))

// Coloring longer text stalls the window; a page is drawn whole up to what can be read at once.
const HIGHLIGHT_MAX_BYTES = 512 * 1024

function formattedAttachment(content: string, language: string) {
  if (language === 'markdown') {
    return <Markdown variant="document" content={content} />
  }
  if (language === 'mermaid') {
    return <Diagram content={content} />
  }
  return (
    <pre className="font-mono text-sm">
      <Highlight code={content} language={language} />
    </pre>
  )
}

const useAttachmentTextPreview = createAttachmentTextPreviewHook({
  useState,
  useEffect,
  useCallback
})

async function exportTextAttachment({
  action,
  path,
  source,
  setBusy,
  setBusyAction,
  setError,
  onCopied,
  t
}: {
  action: 'copy' | 'save'
  path: string
  source: AttachmentTextSource
  setBusy: (busy: boolean) => void
  setBusyAction: (action: 'copy' | 'save' | null) => void
  setError: (error: string) => void
  onCopied: () => void
  t: Translate
}): Promise<void> {
  setError('')
  if (source.disposed) {
    return
  }
  setBusy(true)
  setBusyAction(action)
  try {
    if (action === 'copy') {
      const content = await source.copyText()
      source.assertCurrent()
      // Only clipboard write failures toast here; read and staleness errors stay in the banner.
      const written = await copyClipboardText({
        text: content,
        failureMessage: t('components.native-chat.composerWorkspace.copyFailed', 'Failed to copy')
      })
      if (!written) {
        return
      }
      source.assertCurrent()
      onCopied()
    } else {
      await saveNativeChatAttachment(
        path.split(/[\\/]/).at(-1) || 'attachment.txt',
        source.bytes(),
        () => source.assertCurrent()
      )
    }
  } catch (cause) {
    if (!source.disposed) {
      setError(cause instanceof Error ? cause.message : 'Unable to export attachment. Try again.')
    }
  } finally {
    if (!source.disposed) {
      setBusy(false)
      setBusyAction(null)
    }
  }
}

/** Switches a page between its preview and its code, where a page that can't be edited says why. */
function PageViewBar({
  path,
  showsCode,
  onShowsCodeChange,
  canDraw,
  keptBy
}: {
  path: string
  showsCode: boolean
  onShowsCodeChange: (showsCode: boolean) => void
  canDraw: boolean
  /** The computer that keeps the file; null for a version of it. */
  keptBy: RuntimeClientTarget | null
}) {
  return (
    <>
      {canDraw ? (
        <div className="flex shrink-0 items-center border-b border-border px-3.5 py-1.5">
          <NativeChatHtmlViewToggle
            previewing={!showsCode}
            previewAvailable
            onChange={(previewing) => onShowsCodeChange(!previewing)}
          />
        </div>
      ) : null}
      {showsCode && keptBy?.kind === 'environment' ? (
        <ChatFileReadOnlyNotice path={path} environmentId={keptBy.environmentId} />
      ) : null}
    </>
  )
}

export function NativeChatTextAttachmentPreview({
  path,
  text,
  textName,
  stagedScope,
  target,
  runtimeContext,
  onClose
}: {
  path: string
  text?: string
  /** The file `text` is a version of; a paste has none. */
  textName?: string
  stagedScope?: string
  target: RuntimeClientTarget | null
  runtimeContext?: RuntimeFileOperationArgs | null
  onClose: () => void
}) {
  const t = useTranslate()
  useUiLanguageRevision()
  const read = useMemo(
    () => createChatAttachmentReader(target, text, stagedScope),
    [stagedScope, target, text]
  )
  const {
    source,
    revision,
    busy,
    error: previewError,
    readError,
    setError,
    setBusy,
    demand,
    retry
  } = useAttachmentTextPreview(path, read)
  const language = /\.(mmd|mermaid)$/i.test(path) ? 'mermaid' : detectLanguage(path)
  const size = source.size
  const ownsFormat = text === undefined || textName !== undefined
  const isPage = ownsFormat && isHtmlFilePath(path)
  const [showsCode, setShowsCode] = useState(false)
  const format =
    ownsFormat &&
    language !== 'plaintext' &&
    size !== null &&
    size <= (isPage ? ATTACHMENT_TEXT_COPY_MAX_BYTES : HIGHLIGHT_MAX_BYTES)
  const { content, error: wholeTextError } = useWholeAttachmentText(source, format, isPage)
  const error = previewError || wholeTextError
  const canDrawPage =
    isPage && !readError && content !== null && (size ?? 0) <= ATTACHMENT_TEXT_COPY_MAX_BYTES
  const drawsPage = canDrawPage && !showsCode
  const [busyAction, setBusyAction] = useState<'copy' | 'save' | null>(null)
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current)
      }
    },
    []
  )

  const markCopied = useCallback(() => {
    setCopied(true)
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current)
    }
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null
      setCopied(false)
    }, 1500)
  }, [])

  const close = useCallback(() => {
    source.dispose()
    onClose()
  }, [source, onClose])

  const name =
    text === undefined
      ? chatTextAttachmentName(
          path,
          t('components.native-chat.composer.pastedTextLabel', 'Pasted text')
        )
      : (textName ?? t('components.native-chat.composer.pastedTextLabel', 'Pasted text'))
  const run = (action: 'copy' | 'save') =>
    exportTextAttachment({
      action,
      path,
      source,
      setBusy,
      setBusyAction,
      setError,
      onCopied: markCopied,
      t
    })

  const copyTooLarge = (source.size ?? 0) > ATTACHMENT_TEXT_COPY_MAX_BYTES
  const menu = useNativeChatAttachmentPreviewActions({
    path,
    isUnsavedPaste: text !== undefined,
    isClientFile: Boolean(stagedScope),
    target,
    runtimeContext,
    onOpened: close
  })

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          close()
        }
      }}
    >
      <DialogContent
        surface="panel"
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus({ preventScroll: true })
          }
        }}
        className="flex h-[88vh] max-h-[calc(100vh-2rem)] min-h-0 w-[calc(100vw-2rem)] max-w-6xl flex-col overflow-hidden sm:max-w-6xl"
      >
        <span role="status" className="sr-only">
          {copied &&
            t('components.native-chat.textAttachmentPreview.copiedContents', 'Copied contents')}
        </span>
        <ImagePreviewEscapeContext value={busy ? null : close}>
          <NativeChatAttachmentPreviewHeader
            filePath={text !== undefined && !textName ? 'pasted.txt' : path}
            title={name}
            copy={{
              onCopy: () => void run('copy'),
              disabled: busy || source.size === null || copyTooLarge,
              copied,
              tooLarge: copyTooLarge
            }}
            save={{
              streamFrom:
                !stagedScope &&
                text === undefined &&
                target?.kind === 'environment' &&
                error === 'This file is too large to preview.'
                  ? target
                  : undefined,
              onSave: () => void run('save'),
              disabled: busy || source.size === null,
              saving: busy && busyAction === 'save'
            }}
            menu={menu}
          />
        </ImagePreviewEscapeContext>
        {error ? (
          <div
            role="alert"
            className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-muted/30 px-4 py-2.5 text-sm"
          >
            <p className="min-w-0">{formatAttachmentPreviewError(error, t)}</p>
            {error === 'This file is too large to preview.' ? null : (
              <Button variant="outline" size="sm" disabled={busy} onClick={retry}>
                {t('common.retry', 'Retry')}
              </Button>
            )}
          </div>
        ) : null}
        {isPage ? (
          <PageViewBar
            path={path}
            showsCode={showsCode}
            onShowsCodeChange={setShowsCode}
            canDraw={canDrawPage}
            keptBy={text === undefined ? target : null}
          />
        ) : null}
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col bg-editor-surface',
            drawsPage ? undefined : 'pt-2'
          )}
        >
          {drawsPage ? (
            content === undefined ? (
              <div className="flex flex-1 items-center justify-center text-muted-foreground">
                <LoadingSpinner className="size-5" />
              </div>
            ) : (
              <NativeChatHtmlPage html={content} />
            )
          ) : content && content.length <= HIGHLIGHT_MAX_BYTES ? (
            <div className="scrollbar-editor min-h-0 flex-1 overflow-auto p-4">
              <Suspense fallback={<pre>{content}</pre>}>
                {formattedAttachment(content, language)}
              </Suspense>
            </div>
          ) : (
            <AttachmentTextScrollView source={source} revision={revision} demand={demand} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
