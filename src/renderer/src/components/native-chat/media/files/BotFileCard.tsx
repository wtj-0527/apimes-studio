import { useContext, useEffect, useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { isTerminalLinkActionActivation } from '@/components/terminal-pane/links/gestures/terminal-link-activation'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { hasBuiltInFileView } from '@/store/plugins/file-editors/built-in-file-view'
import { isHtmlFilePath } from '#shared/file-links/html-file-url'
import { chatFileBaseName } from '#shared/native-chat/attachments/chat-file-name'
import { nativeChatAttachmentPreviewKind } from '#shared/native-chat/attachments/native-chat-attachment-preview-kind'
import { createNativeChatFileHref } from '#shared/native-chat/file-access/native-chat-href-routing'
import { NativeChatMarkdownImageOwnerContext } from '../images/native-chat-markdown-image-owner'
import { useNativeChatLinkClick } from '../../links/actions/native-chat-link-click-context'
import { handleChatAttachmentClick } from '../text/native-chat-attachment-click'
import {
  botFileSize,
  cancelBotFileDownload,
  type BotFileDownloadState
} from './bot-file-download-store'
import { BotFileNoPluginNote, BotFileNote } from './BotFileNote'
import { chatFileCardMenuRef } from './chat-file-card-menu'
import { chatFileCardMeta, downloadPercent, fileSizeOrType } from './chat-file-card-words'
import { ChatFileCardLine } from './ChatFileCardLine'
import { ChatFileCardTool } from './ChatFileMoreMenu'
import { ChatFileName } from './ChatFileName'
import { NativeChatAttachmentPreview } from './NativeChatAttachmentPreview'
import { NativeChatInlineAudio } from './NativeChatInlineAudio'
import { NativeChatInlineVideo } from './NativeChatInlineVideo'
import { useChatFileCard } from './use-chat-file-card'
import { useNativeChatAttachmentPreviewActions } from './use-native-chat-attachment-preview-actions'
import type { InlineVideoProblem } from './use-inline-video-source'
import { useChatFileWords } from './versions/chat-file-edits'

const nothing = (): void => {}

/** A file in this chat: a video or recording plays in place, anything else opens from anywhere on
 *  its card. "⋯" holds the rest. */
export function BotFileCard({
  path,
  sentName,
  sentTo,
  runtimeContext
}: {
  path: string
  /** The file's own name, where the stored copy's was changed to suit the disk. */
  sentName?: string | undefined
  /** The chat app that was sent its own copy. */
  sentTo?: string | undefined
  runtimeContext: RuntimeFileOperationArgs | null | undefined
}): React.JSX.Element {
  const owner = useContext(NativeChatMarkdownImageOwnerContext)
  const target = owner?.attachmentTarget ?? runtimeContext?.target ?? null
  const visible = owner?.isVisible !== false
  const onLinkClick = useNativeChatLinkClick()
  const [previewing, setPreviewing] = useState(false)
  if (previewing && !visible) {
    setPreviewing(false)
  }
  const words = useChatFileWords()
  const { t } = words
  const name = sentName ?? chatFileBaseName(path)
  const [problem, setProblem] = useState<InlineVideoProblem | null>(null)
  const showPreview = hasBuiltInFileView(path) && !problem ? () => setPreviewing(true) : null
  const { state, edit, revision, download, opening, menu, dialogs } = useChatFileCard({
    path,
    target,
    visible,
    showPreview
  })
  const browsers = useNativeChatAttachmentPreviewActions({
    path,
    canEditInApp: false,
    target,
    runtimeContext,
    onOpened: nothing
  })
  const moreMenu =
    isHtmlFilePath(path) && browsers.hasMenu && !isWebClientLocation()
      ? { ...menu, browsers: browsers.getActions }
      : menu
  const [measured, setMeasured] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    void botFileSize(path, target, revision).then(
      (bytes) => live && bytes !== null && setMeasured(bytes)
    )
    return () => {
      live = false
    }
  }, [path, target, revision])
  const tool = (variant?: 'media-tool') => (
    <ChatFileCardTool
      variant={variant}
      state={state}
      name={name}
      menu={moreMenu}
      onRetry={download}
      onCancel={() => cancelBotFileDownload(path, target)}
    />
  )
  const meta = chatFileCardMeta({ state, size: measured, name, edit, words })
  const line = <ChatFileCardLine state={state} meta={meta} />
  const failed = state.status === 'failed'
  const kind = problem || !target ? null : nativeChatAttachmentPreviewKind(path)
  const playerKey = JSON.stringify([path, target, revision])
  const onOpen: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    if (showPreview && !isTerminalLinkActionActivation(event)) {
      handleChatAttachmentClick(event, {
        path,
        previewOnly: target?.kind === 'environment',
        onLinkClick,
        openPreview: showPreview
      })
    } else if (isWebClientLocation() && !showPreview) {
      download()
    } else {
      void opening.open(event.currentTarget)
    }
  }
  return (
    <div className="contents" ref={chatFileCardMenuRef(menu)} data-chat-file-card="">
      {kind === 'video' && target ? (
        <NativeChatInlineVideo
          key={playerKey}
          path={path}
          target={target}
          name={name}
          revision={revision}
          visible={visible}
          caption={line}
          failed={failed}
          onProblem={setProblem}
          action={tool('media-tool')}
        />
      ) : kind === 'audio' && target ? (
        <NativeChatInlineAudio
          key={playerKey}
          path={path}
          target={target}
          name={name}
          visible={visible}
          meta={line}
          size={state.status === 'idle' && !edit ? fileSizeOrType(measured, name, t) : null}
          failed={failed}
          onProblem={setProblem}
          action={tool()}
        />
      ) : (
        <BotFileCardView
          path={path}
          name={name}
          state={state}
          meta={meta}
          href={showPreview ? createNativeChatFileHref(path, 'literal') : undefined}
          onOpen={onOpen}
          tool={tool()}
          note={
            <>
              {opening.needsPlugin ? (
                <BotFileNoPluginNote
                  path={path}
                  readOnly={opening.readOnly()}
                  onOpenOutside={() => void opening.openOutside()}
                />
              ) : null}
              {problem ? (
                <PlaybackProblemNote
                  problem={problem}
                  audio={nativeChatAttachmentPreviewKind(path) === 'audio'}
                  onRetry={() => setProblem(null)}
                />
              ) : null}
              {sentTo && edit ? (
                <BotFileNote
                  text={t(
                    'components.native-chat.botFile.external',
                    'The copy sent to {{app}} won’t change.',
                    { app: sentTo }
                  )}
                />
              ) : null}
            </>
          }
        />
      )}
      {previewing && (
        <NativeChatAttachmentPreview
          runtimeContext={runtimeContext}
          key={playerKey}
          path={path}
          target={target}
          onClose={() => setPreviewing(false)}
        />
      )}
      {dialogs}
    </div>
  )
}

function PlaybackProblemNote({
  problem,
  audio,
  onRetry
}: {
  problem: InlineVideoProblem
  audio: boolean
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (problem.kind === 'unsupported') {
    return (
      <BotFileNote
        text={
          audio
            ? t(
                'components.native-chat.botFile.audioUnsupported',
                'This recording’s format can’t be played here. Download it to open it in another app.'
              )
            : t(
                'components.native-chat.botFile.videoUnsupported',
                'This video’s format can’t be played here. Download it to open it in another app.'
              )
        }
      />
    )
  }
  return (
    <BotFileNote
      text={
        problem.detail ??
        (audio
          ? t(
              'components.native-chat.botFile.audioUnreadable',
              'Couldn’t read this recording. It may have been moved or deleted.'
            )
          : t(
              'components.native-chat.botFile.videoUnreadable',
              'Couldn’t read this video. It may have been moved or deleted.'
            ))
      }
      actions={[{ label: t('common.retry', 'Retry'), run: onRetry }]}
    />
  )
}

export function BotFileCardView({
  path,
  name,
  state,
  meta,
  href,
  onOpen,
  tool,
  note
}: {
  path: string
  name: string
  state: BotFileDownloadState
  meta: string
  /** Lets a right-click offer what the chat's own file links do. */
  href?: string | undefined
  onOpen: React.MouseEventHandler<HTMLButtonElement>
  tool: React.ReactNode
  /** Why the file isn't shown here, and what to do instead. */
  note?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const failed = state.status === 'failed'
  const running = state.status === 'running'
  const percent = downloadPercent(state)
  return (
    <div className="flex w-full min-w-0 flex-col items-start gap-1">
      <div
        data-testid="bot-file-card"
        data-state={state.status}
        className={cn(
          // A fixed width, so progress, errors and the tool swap in place without moving the column.
          'relative flex w-[min(20rem,100%)] items-center overflow-hidden rounded-lg border pr-2 hover:bg-accent/20',
          failed ? 'border-destructive/70' : 'border-chat-code-border'
        )}
        title={failed ? state.detail : undefined}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-l-lg py-2 pr-1 pl-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={`${t('components.native-chat.botFile.open', 'Open')}: ${name}`}
          aria-description={meta}
          data-native-chat-link-href={href}
          onClick={onOpen}
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-chat-code-surface">
            <FileTypeIcon filePath={path} className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm text-chat-foreground">
              <ChatFileName name={name} />
            </span>
            <span
              className={cn(
                'truncate text-xs tabular-nums',
                failed ? 'text-destructive' : 'text-chat-foreground-faint'
              )}
              aria-live="polite"
            >
              <ChatFileCardLine state={state} meta={meta} />
            </span>
          </span>
        </button>
        {tool}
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
      {note}
    </div>
  )
}
