import { useContext, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { NativeChatAttachmentPreview } from './NativeChatAttachmentPreview'
import { NativeChatMarkdownImageOwnerContext } from '../images/native-chat-markdown-image-owner'
import { nativeChatAttachmentPreviewKind } from '../../../../../../shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { handleChatAttachmentClick } from '../text/native-chat-attachment-click'
import { useNativeChatLinkClick } from '../../links/actions/native-chat-link-click-context'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { Download, ExternalLink, RotateCw, X } from 'lucide-react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatBytes } from '../../../../../../shared/text/format-bytes'
import {
  formatDownloadAmount,
  formatDownloadSpeed
} from '../../../../../../shared/attachment-text/download-progress'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import {
  chatFileBaseName,
  chatFileTypeLabel,
  splitChatFileName
} from '../../../../../../shared/native-chat/attachments/chat-file-name'
import { NativeChatInlineVideo } from './NativeChatInlineVideo'
import type { InlineVideoProblem } from './use-inline-video-source'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import {
  botFileSize,
  cancelBotFileDownload,
  startBotFileDownload,
  useBotFileDownloadState,
  type BotFileDownloadState
} from './bot-file-download-store'

/** A file a bot sent to this chat: type icon, name, size and one action; saving shows progress in place. */
export function BotFileCard({
  path,
  runtimeContext
}: {
  path: string
  runtimeContext: RuntimeFileOperationArgs | null | undefined
}): React.JSX.Element {
  const owner = useContext(NativeChatMarkdownImageOwnerContext)
  const target = owner?.attachmentTarget ?? runtimeContext?.target ?? null
  const onLinkClick = useNativeChatLinkClick()
  const [preview, setPreview] = useState(false)
  if (preview && owner?.isVisible === false) {
    setPreview(false)
  }
  const t = useTranslate()
  const remote = target?.kind === 'environment'
  const previewable = !/\.apk$/i.test(path) && nativeChatAttachmentPreviewKind(path) !== 'none'
  const state = useBotFileDownloadState(path, target)
  const [size, setSize] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    void botFileSize(path, target).then((bytes) => live && bytes !== null && setSize(bytes))
    return () => {
      live = false
    }
  }, [path, target])
  const savedPath = state.status === 'done' ? state.savedPath : null
  const [problem, setProblem] = useState<InlineVideoProblem | null>(null)
  const onStart = () => startBotFileDownload(path, target)
  const onCancel = () => cancelBotFileDownload(path, target)
  const onOpen = savedPath
    ? () =>
        void window.api.shell
          .openPath(savedPath, LOCAL_EXECUTION_HOST_ID)
          .catch(() =>
            toast.error(
              t(
                'components.native-chat.textAttachmentPreview.openFailed',
                'Unable to open attachment. Try again.'
              )
            )
          )
    : null
  const video = nativeChatAttachmentPreviewKind(path) === 'video'
  if (video && target && !problem) {
    const name = chatFileBaseName(path)
    return (
      <NativeChatInlineVideo
        key={JSON.stringify([path, target])}
        path={path}
        target={target}
        visible={owner?.isVisible !== false}
        caption={botFileMeta(state, size, name, t)}
        onProblem={setProblem}
        action={
          <BotFileAction
            variant="media-tool"
            state={state}
            name={name}
            onStart={onStart}
            onCancel={onCancel}
            onOpen={onOpen}
          />
        }
      />
    )
  }
  return (
    <>
      {preview && (
        <NativeChatAttachmentPreview
          runtimeContext={runtimeContext}
          key={JSON.stringify([path, target])}
          path={path}
          target={target}
          onClose={() => setPreview(false)}
        />
      )}
      <BotFileCardView
        onPreview={
          previewable && !problem
            ? (event) =>
                handleChatAttachmentClick(event, {
                  path,
                  previewOnly: remote,
                  onLinkClick,
                  openPreview: () => setPreview(true)
                })
            : undefined
        }
        path={path}
        state={state}
        size={size}
        onStart={onStart}
        onCancel={onCancel}
        onOpen={onOpen}
        note={
          problem?.kind === 'unsupported'
            ? {
                text: t(
                  'components.native-chat.botFile.videoUnsupported',
                  'This video’s format can’t be played here. Download it to open it in another app.'
                )
              }
            : problem
              ? {
                  text:
                    problem.detail ??
                    t(
                      'components.native-chat.botFile.videoUnreadable',
                      'Couldn’t read this video. It may have been moved or deleted.'
                    ),
                  onRetry: () => setProblem(null)
                }
              : undefined
        }
      />
    </>
  )
}

export function BotFileCardView({
  onPreview,
  path,
  state,
  size,
  onStart,
  onCancel,
  onOpen,
  note
}: {
  onPreview?: React.MouseEventHandler<HTMLButtonElement>
  path: string
  state: BotFileDownloadState
  size: number | null
  onStart: () => void
  onCancel: () => void
  /** Opens the saved copy; null when there is none to open (the web client hands it to the browser). */
  onOpen: (() => void) | null
  /** Why a video is shown as a card instead of playing here. */
  note?: { text: string; onRetry?: () => void }
}): React.JSX.Element {
  const t = useTranslate()
  const name = chatFileBaseName(path)
  const systemOpenLabel = t('components.native-chat.botFile.systemOpen', 'Open with system app')
  const { stem, extension } = splitChatFileName(name)
  const failed = state.status === 'failed'
  const running = state.status === 'running'
  const percent = running && state.total > 0 ? Math.floor((state.bytes * 100) / state.total) : 0
  const href = onPreview ? createNativeChatFileHref(path, 'literal') : undefined
  const primary = onPreview ?? (running ? null : state.status === 'done' ? onOpen : onStart)
  const primaryLabel =
    onPreview || state.status === 'done'
      ? t('components.native-chat.botFile.open', 'Open')
      : failed
        ? t('components.native-chat.botFile.retry', 'Retry download')
        : t('components.native-chat.botFile.download', 'Download')
  const body = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-chat-code-surface">
        <FileTypeIcon filePath={path} className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 text-sm text-chat-foreground">
          <span className="truncate">{stem}</span>
          <span className="shrink-0">{extension}</span>
        </span>
        <span
          className={cn(
            'truncate text-xs tabular-nums',
            failed ? 'text-destructive' : 'text-chat-foreground-faint'
          )}
          aria-live="polite"
        >
          {botFileMeta(state, size, name, t)}
        </span>
      </span>
    </>
  )
  const card = (
    <div
      data-testid="bot-file-card"
      data-state={state.status}
      className={cn(
        // A fixed width, so progress, errors and the action swap in place without moving the column.
        'relative flex w-[min(20rem,100%)] items-center gap-1 overflow-hidden rounded-lg border pr-1.5',
        failed ? 'border-destructive/70' : 'border-chat-code-border'
      )}
      title={failed ? state.detail : undefined}
    >
      {primary ? (
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-l-lg py-2 pl-2.5 text-left hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          data-native-chat-link-href={href}
          onClick={primary}
        >
          <span className="sr-only">{`${primaryLabel}: `}</span>
          {body}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2.5">{body}</div>
      )}
      {onPreview && (
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0"
          data-native-chat-link-href={href}
          onClick={onPreview}
        >
          {primaryLabel}
        </Button>
      )}
      {onPreview && onOpen && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label={systemOpenLabel}
              onClick={onOpen}
            >
              <ExternalLink className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{systemOpenLabel}</TooltipContent>
        </Tooltip>
      )}
      <BotFileAction
        state={onPreview && state.status === 'done' ? { status: 'idle' } : state}
        name={name}
        onStart={onStart}
        onCancel={onCancel}
        onOpen={onOpen}
      />
      {running ? (
        <span
          role="progressbar"
          aria-label={name}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="absolute inset-x-0 bottom-0 h-0.5 bg-foreground/10"
        >
          <span
            className="block h-full bg-foreground/70 transition-[width] duration-300 ease-linear motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        </span>
      ) : null}
    </div>
  )
  if (!note) {
    return card
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      {card}
      <p className="max-w-80 text-xs text-chat-foreground-faint" role="status">
        {note.text}
        {note.onRetry ? (
          <Button variant="link" size="xs" className="h-auto px-1.5 py-0" onClick={note.onRetry}>
            {t('common.retry', 'Retry')}
          </Button>
        ) : null}
      </p>
    </div>
  )
}

function BotFileAction({
  variant = 'ghost-muted',
  state,
  name,
  onStart,
  onCancel,
  onOpen
}: {
  /** `media-tool` over a picture, where a finished download's Open is an icon too. */
  variant?: 'ghost-muted' | 'media-tool'
  state: BotFileDownloadState
  name: string
  onStart: () => void
  onCancel: () => void
  onOpen: (() => void) | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (state.status === 'done' && !(variant === 'media-tool' && onOpen)) {
    return onOpen ? (
      <Button variant="ghost" size="xs" className="shrink-0" onClick={onOpen}>
        {t('components.native-chat.botFile.open', 'Open')}
      </Button>
    ) : null
  }
  const [Icon, label, onClick] =
    state.status === 'running'
      ? [X, t('components.native-chat.botFile.cancel', 'Cancel download'), onCancel]
      : state.status === 'failed'
        ? [RotateCw, t('components.native-chat.botFile.retry', 'Retry download'), onStart]
        : state.status === 'done' && onOpen
          ? [
              ExternalLink,
              t('components.native-chat.botFile.systemOpen', 'Open with system app'),
              onOpen
            ]
          : [Download, t('components.native-chat.botFile.download', 'Download'), onStart]
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant={variant}
          size="icon-toolbar"
          className="shrink-0"
          aria-label={`${label}: ${name}`}
          onClick={onClick}
        >
          <Icon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

function botFileMeta(
  state: BotFileDownloadState,
  size: number | null,
  name: string,
  t: Translate
): string {
  const type = chatFileTypeLabel(name) ?? t('components.native-chat.botFile.file', 'File')
  const described = size === null ? type : `${type} · ${formatBytes(size)}`
  switch (state.status) {
    case 'running':
      return state.total > 0
        ? t(
            'components.native-chat.botFile.progress',
            '{{percent}}% · {{bytes}} / {{total}} · {{speed}}/s',
            {
              percent: Math.floor((state.bytes * 100) / state.total),
              ...formatDownloadAmount(state.bytes, state.total),
              speed: formatDownloadSpeed(state.speed)
            }
          )
        : t('components.native-chat.botFile.starting', 'Starting download…')
    case 'done':
      return state.savedPath
        ? t('components.native-chat.botFile.savedToDownloads', 'Saved to Downloads · {{size}}', {
            size: size === null ? type : formatBytes(size)
          })
        : t('components.native-chat.botFile.saved', 'Saved · {{size}}', {
            size: size === null ? type : formatBytes(size)
          })
    case 'failed':
      return state.reason
    case 'idle':
      return described
  }
}
