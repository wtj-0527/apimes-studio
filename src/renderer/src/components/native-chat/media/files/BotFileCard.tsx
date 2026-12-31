import { useContext, useEffect, useState } from 'react'
import { NativeChatAttachmentPreview } from './NativeChatAttachmentPreview'
import { NativeChatMarkdownImageOwnerContext } from '../images/native-chat-markdown-image-owner'
import { nativeChatAttachmentPreviewKind } from '../../../../../../shared/native-chat/attachments/native-chat-attachment-preview-kind'
import {
  handleChatAttachmentClick,
  prefersAttachmentPreview
} from '../text/native-chat-attachment-click'
import { useNativeChatLinkClick } from '../../links/actions/native-chat-link-click-context'
import { isTerminalLinkActionActivation } from '@/components/terminal-pane/links/gestures/terminal-link-activation'
import { hasBuiltInFileView } from '@/store/plugins/file-editors/built-in-file-view'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { Download, Eye, FolderOpen, RotateCw, X } from 'lucide-react'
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
import { verbatim } from '#shared/branding/apimes-brand'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { basename, dirname } from '@/lib/path'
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
import { chatFileCardMenuRef } from './chat-file-card-menu'
import { showSavedBotFileInFolder } from './saved-bot-file-open'
import { useBotFileOpen } from './use-bot-file-open'
import { OpenWithMenu } from '@/components/file-actions/open-with/OpenWithMenu'
import { BotFileNoPluginNote, BotFileNote } from './BotFileNote'

/** A file a bot sent to this chat: type icon, name, size, Open and one action; saving shows progress in place. */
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
  const previewable = hasBuiltInFileView(path)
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
  const onStart = () => void startBotFileDownload(path, target)
  const onCancel = () => cancelBotFileDownload(path, target)
  const onShowFolder = savedPath
    ? () => void showSavedBotFileInFolder({ path, target, savedPath })
    : null
  const showPreview = previewable && !problem ? () => setPreview(true) : null
  const opening = useBotFileOpen({ path, target, savedPath, showPreview })
  const cardMenu = {
    ref: chatFileCardMenuRef({
      saveAs: savedPath ? onStart : null,
      openWith: opening.openWithMenu
    }),
    'data-chat-file-card': ''
  }
  const video = nativeChatAttachmentPreviewKind(path) === 'video'
  if (video && target && !problem) {
    const name = chatFileBaseName(path)
    return (
      <div className="contents" {...cardMenu}>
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
              onShowFolder={onShowFolder}
            />
          }
        />
      </div>
    )
  }
  return (
    <div className="contents" {...cardMenu}>
      {preview && (
        <NativeChatAttachmentPreview
          runtimeContext={runtimeContext}
          key={JSON.stringify([path, target])}
          path={path}
          target={target}
          onClose={() => setPreview(false)}
        />
      )}
      {opening.ask && (
        <OpenWithMenu
          openWith={opening.ask.openWith}
          anchor={opening.ask.button}
          onPick={(choice) => void opening.pick(choice)}
          onClose={opening.closeAsk}
        />
      )}
      <BotFileCardView
        onPreview={
          showPreview
            ? (event) => {
                const plain = isTerminalLinkActionActivation(event)
                if (
                  plain &&
                  (remote || prefersAttachmentPreview(path) || opening.opensElsewhere())
                ) {
                  void opening.open(event.currentTarget)
                  return
                }
                // The copy holds the user's edits; the original is never written.
                if (plain && savedPath && !remote && opening.hasEditor) {
                  void opening.openInEditor()
                  return
                }
                handleChatAttachmentClick(event, {
                  path,
                  previewOnly: remote,
                  onLinkClick,
                  openPreview: showPreview
                })
              }
            : undefined
        }
        path={path}
        state={state}
        size={size}
        onStart={onStart}
        onCancel={onCancel}
        onOpen={isWebClientLocation() ? null : (event) => void opening.open(event.currentTarget)}
        onShowFolder={onShowFolder}
        note={
          opening.needsPlugin ? (
            <BotFileNoPluginNote
              path={path}
              readOnly={opening.readOnly()}
              onOpenOutside={() => void opening.openOutside()}
            />
          ) : problem?.kind === 'unsupported' ? (
            <BotFileNote
              text={t(
                'components.native-chat.botFile.videoUnsupported',
                'This video’s format can’t be played here. Download it to open it in another app.'
              )}
            />
          ) : problem ? (
            <BotFileNote
              text={
                problem.detail ??
                t(
                  'components.native-chat.botFile.videoUnreadable',
                  'Couldn’t read this video. It may have been moved or deleted.'
                )
              }
              actions={[{ label: t('common.retry', 'Retry'), run: () => setProblem(null) }]}
            />
          ) : undefined
        }
      />
    </div>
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
  onShowFolder,
  note
}: {
  onPreview?: React.MouseEventHandler<HTMLButtonElement>
  path: string
  state: BotFileDownloadState
  size: number | null
  onStart: () => void
  onCancel: () => void
  /** Opens a file with no preview in its default app; null in the web client, which has none. */
  onOpen: React.MouseEventHandler<HTMLButtonElement> | null
  /** Shows the saved copy in the file manager; null until there is one on this computer. */
  onShowFolder: (() => void) | null
  /** Why the file isn't shown here, and what to do instead. */
  note?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const name = chatFileBaseName(path)
  const { stem, extension } = splitChatFileName(name)
  const failed = state.status === 'failed'
  const running = state.status === 'running'
  const percent = running && state.total > 0 ? Math.floor((state.bytes * 100) / state.total) : 0
  const href = onPreview ? createNativeChatFileHref(path, 'literal') : undefined
  const open = onPreview ?? (running || failed ? null : onOpen)
  const openLabel = t('components.native-chat.botFile.open', 'Open')
  const primary = open ?? (running ? null : onStart)
  const primaryLabel = open
    ? openLabel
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
      title={
        failed ? state.detail : state.status === 'done' ? (state.savedPath ?? undefined) : undefined
      }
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
      {open && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              className="shrink-0"
              aria-label={`${openLabel}: ${name}`}
              data-native-chat-link-href={href}
              onClick={open}
            >
              <Eye className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {openLabel}
          </TooltipContent>
        </Tooltip>
      )}
      <BotFileAction
        state={state}
        name={name}
        onStart={onStart}
        onCancel={onCancel}
        onShowFolder={onShowFolder}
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
      {note}
    </div>
  )
}

function BotFileAction({
  variant = 'ghost-muted',
  state,
  name,
  onStart,
  onCancel,
  onShowFolder
}: {
  /** `media-tool` over a picture. */
  variant?: 'ghost-muted' | 'media-tool'
  state: BotFileDownloadState
  name: string
  onStart: () => void
  onCancel: () => void
  onShowFolder: (() => void) | null
}): React.JSX.Element {
  const t = useTranslate()
  const [Icon, label, onClick] =
    state.status === 'running'
      ? [X, t('components.native-chat.botFile.cancel', 'Cancel download'), onCancel]
      : state.status === 'failed'
        ? [RotateCw, t('components.native-chat.botFile.retry', 'Retry download'), onStart]
        : state.status === 'done' && onShowFolder
          ? [
              FolderOpen,
              t('components.native-chat.botFile.openFolder', 'Open folder'),
              onShowFolder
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
        ? savedToFolder(state.savedPath, size === null ? type : formatBytes(size), t)
        : t('components.native-chat.botFile.saved', 'Saved · {{size}}', {
            size: size === null ? type : formatBytes(size)
          })
    case 'failed':
      return state.reason
    case 'idle':
      return described
  }
}

function savedToFolder(savedPath: string, size: string, t: Translate): string {
  const parent = dirname(savedPath)
  const folder = basename(parent) || parent
  // macOS and Windows show this folder by its translated name.
  return folder.toLowerCase() === 'downloads'
    ? t('components.native-chat.botFile.savedToDownloads', 'Saved to Downloads · {{size}}', {
        size
      })
    : t('components.native-chat.botFile.savedToFolder', 'Saved to {{folder}} · {{size}}', {
        folder: verbatim(folder),
        size
      })
}
