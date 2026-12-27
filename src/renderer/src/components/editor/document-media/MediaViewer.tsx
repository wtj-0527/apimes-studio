import { Button } from '@/components/ui/button'
import { useAppViewExternalStore } from '@/store/retained-views/app-state-view'
import {
  isNoteInFlight,
  subscribeToNotesInFlight
} from '@/store/slices/diff-comments/notes-send-in-flight'
import type { NativeChatMediaNote } from '@/components/native-chat/media/notes/native-chat-media-notes'
import { lazy, Suspense, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { useActiveEditorTransientDraft } from '@/components/diff-comments/active-diff-comment-drafts'
import type { RuntimeFileReadArgs } from '@/runtime/files/runtime-file-client-types'
import { BinaryFileDefaultAppButton } from './BinaryFileDefaultAppButton'
import type { EditorTabViewStateOwner } from '@/components/editor/model-lifetime/retention/editor-view-state-cache'
import { useMediaPlayback } from './use-media-playback'
import { readVideoTabNotes, saveVideoTabNotes } from './video-tab-notes'

const VideoNotesViewer = lazy(async () => ({
  default: (await import('@/components/native-chat/media/notes/NativeChatMediaViewer'))
    .NativeChatMediaViewer
}))

export default function MediaViewer({
  src,
  mimeType,
  filePath,
  worktreeId,
  source,
  autoPlay = false,
  playbackCacheKey = null,
  viewStateOwner
}: {
  src: string
  mimeType: string
  filePath: string
  worktreeId?: string
  /** Where the bytes were read from; a remote file is downloaded before the default app opens it. */
  source?: RuntimeFileReadArgs
  autoPlay?: boolean
  playbackCacheKey?: string | null
  viewStateOwner?: EditorTabViewStateOwner
}): React.JSX.Element {
  const t = useTranslate()
  const containerRef = useRef<HTMLDivElement>(null)
  const mediaRef = useRef<HTMLMediaElement>(null)
  const [failed, setFailed] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const audio = mimeType.startsWith('audio/')
  const [tabPlayer, setTabPlayer] = useState<{
    player: HTMLMediaElement
    initial: readonly NativeChatMediaNote[]
  } | null>(null)
  const notes = useAppViewExternalStore(subscribeToNotesInFlight, () => {
    if (tabPlayer || audio || !viewStateOwner) {
      return undefined
    }
    const saved = readVideoTabNotes(viewStateOwner)
    return isNoteInFlight(saved) ? null : saved
  })
  const rememberDraft = (next: readonly NativeChatMediaNote[]): void => {
    if (viewStateOwner) {
      saveVideoTabNotes(viewStateOwner, next)
    }
  }
  const opener = useRef<HTMLButtonElement>(null)
  const canAnnotate =
    viewStateOwner &&
    worktreeId !== undefined &&
    !audio &&
    !failed &&
    !window.matchMedia('(pointer: coarse)').matches
  const showDefaultApp = source && !isPairedWebClientWindow()
  useActiveEditorTransientDraft(isPlaying || Boolean(tabPlayer), containerRef)
  useMediaPlayback({
    mediaRef,
    src,
    autoPlay,
    playbackCacheKey,
    viewStateOwner,
    onPlayingChange: setIsPlaying
  })

  const playerProps = {
    ref: (element: HTMLMediaElement | null): void => {
      mediaRef.current = element
    },
    controls: true,
    preload: 'metadata',
    'aria-label': filePath.split(/[/\\]/).pop() || filePath,
    onError: (): void => setFailed(true)
  }
  return (
    <div
      ref={containerRef}
      className="flex h-full min-h-0 flex-col bg-background"
      data-orca-media-viewer
    >
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        {failed ? (
          <p className="text-sm text-muted-foreground" role="alert">
            {t(
              'mediaPreview.unavailable',
              'Unable to play this media file. The file may be unavailable or use an unsupported codec.'
            )}
          </p>
        ) : audio ? (
          <audio {...playerProps} className="w-full max-w-lg" />
        ) : (
          <video
            {...playerProps}
            hidden={Boolean(tabPlayer)}
            playsInline
            className="max-h-full max-w-full"
          />
        )}
      </div>
      {(canAnnotate || showDefaultApp) && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t px-3 py-2">
          {canAnnotate && (
            <Button
              ref={opener}
              disabled={notes === null}
              variant="outline"
              size="sm"
              onClick={() => {
                const media = mediaRef.current
                if (media && notes) {
                  media.pause()
                  setTabPlayer({ player: media, initial: notes })
                }
              }}
            >
              {notes === null
                ? t('components.native-chat.question.sending', 'Sending…')
                : notes?.length
                  ? t('mediaPreview.notesCount', 'Edit notes ({{count}})', { count: notes.length })
                  : t('components.native-chat.notes.annotate', 'Annotate')}
            </Button>
          )}
          {showDefaultApp && <BinaryFileDefaultAppButton source={source} />}
        </div>
      )}
      {tabPlayer && viewStateOwner && worktreeId !== undefined && (
        <Suspense fallback={null}>
          <VideoNotesViewer
            open
            kind="video"
            startAnnotating
            src={src}
            title={playerProps['aria-label']}
            source={{ path: filePath }}
            opener={opener}
            initialNotes={tabPlayer.initial}
            videoTab={{
              worktreeId,
              filePath,
              owner: viewStateOwner,
              player: tabPlayer.player,
              onDraft: rememberDraft
            }}
            onOpenChange={(open) => {
              if (!open) {
                setTabPlayer(null)
              }
            }}
          />
        </Suspense>
      )}
    </div>
  )
}
