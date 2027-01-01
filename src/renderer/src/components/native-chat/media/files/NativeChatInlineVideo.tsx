import { useEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMediaPlayback } from '@/components/editor/document-media/use-media-playback'
import { setWithLRU } from '@/lib/editor/view-state/editor-view-state-cache'
import { TransferLine } from '@/components/transfer-progress/TransferLine'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { mediaClock } from '#shared/media-playback/media-clock'
import { ChatFileName } from './ChatFileName'
import { chatFileCoverSrc, useChatFileCover } from './use-chat-file-cover'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  diagnoseInlineVideo,
  useInlineVideoSource,
  type InlineVideoProblem
} from './use-inline-video-source'

type VideoSize = { width: number; height: number }

// Kept past the row, so scrolling back to a video lays it out at once.
const knownSizes = new Map<string, VideoSize>()

/** A landscape video is 24rem wide; a portrait one is as tall as a square one would be. */
function frameStyle(size: VideoSize | undefined): React.CSSProperties {
  const ratio = size ? size.width / size.height : 16 / 9
  return {
    aspectRatio: String(ratio),
    width: ratio > 1 ? 'min(24rem, 100%)' : `min(100%, calc(24rem * ${ratio}))`
  }
}

/** A video played where it sits in the chat: first picture and Play, then the browser's own
 *  controls. One on another computer shows its host's small cover, and is read once pressed. */
export function NativeChatInlineVideo({
  path,
  target,
  name,
  revision,
  visible,
  caption,
  failed,
  action,
  onProblem
}: {
  path: string
  target: RuntimeClientTarget
  name: string
  /** Which edit of the file this shows. */
  revision: number
  /** False while this chat is mounted but not shown. */
  visible: boolean
  /** A save under way or done, an edit, or the size. */
  caption: React.ReactNode
  failed: boolean
  /** The file's one tool, over the picture's corner. */
  action: React.ReactNode
  /** Must be stable. */
  onProblem: (problem: InlineVideoProblem) => void
}): React.JSX.Element {
  const t = useTranslate()
  const mediaRef = useRef<HTMLVideoElement>(null)
  const [started, setStarted] = useState(false)
  const [playing, setPlaying] = useState(false)
  const key = JSON.stringify([path, target])
  const [size, setSize] = useState(() => knownSizes.get(key))
  const [duration, setDuration] = useState(0)
  const frameRef = useRef<HTMLDivElement>(null)
  const known = useChatFileCover(frameRef, path, target, revision)
  const cover = known?.cover
  const length = duration || known?.durationSec || 0
  const { src, progress } = useInlineVideoSource({
    path,
    target,
    kind: 'video',
    wanted: started,
    onProblem
  })
  useMediaPlayback({
    mediaRef,
    src,
    playbackCacheKey: `chat-video:${key}`,
    onPlayingChange: setPlaying
  })
  const startRef = useRef(false)
  useEffect(() => {
    // Play was pressed before there was anything to play.
    if (src && startRef.current) {
      void mediaRef.current?.play().catch(() => undefined)
    }
  }, [src])
  useEffect(() => {
    if (!visible) {
      startRef.current = false
      mediaRef.current?.pause()
    }
  }, [visible])
  const waiting = started && !src
  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5" data-testid="chat-inline-video">
      <div
        ref={frameRef}
        className={cn(
          'group relative max-w-full overflow-hidden rounded-lg',
          src || cover ? 'bg-black' : 'bg-muted'
        )}
        style={frameStyle(size ?? cover)}
      >
        <video
          ref={mediaRef}
          controls={started && !waiting}
          controlsList="nodownload noplaybackrate noremoteplayback"
          disablePictureInPicture
          preload="metadata"
          playsInline
          aria-label={name}
          className="absolute inset-0 size-full object-contain"
          onLoadedMetadata={({ currentTarget: video }) => {
            if (video.videoWidth === 0) {
              onProblem({ kind: 'unsupported' })
              return
            }
            const next = { width: video.videoWidth, height: video.videoHeight }
            setWithLRU(knownSizes, key, next)
            setSize(next)
            setDuration(Number.isFinite(video.duration) ? video.duration : 0)
          }}
          onError={() => {
            // Releasing the source also reports an error, on an element that has none.
            if (mediaRef.current?.getAttribute('src')) {
              void diagnoseInlineVideo(path, target).then(onProblem)
            }
          }}
        />
        {cover && !src ? (
          <img
            src={chatFileCoverSrc(known)}
            alt=""
            className="absolute inset-0 size-full object-contain"
          />
        ) : null}
        {started && !waiting ? null : (
          <button
            type="button"
            className="absolute inset-0 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            disabled={waiting}
            aria-label={`${t('components.native-chat.notes.play', 'Play')}: ${name}`}
            onClick={() => {
              startRef.current = true
              setStarted(true)
              if (src) {
                void mediaRef.current?.play().catch(() => undefined)
              }
            }}
          >
            <span className="flex size-12 items-center justify-center rounded-full border border-media-surface-border bg-media-surface text-media-paper-foreground backdrop-blur-md">
              {waiting ? (
                <LoadingSpinner className="size-5" />
              ) : (
                <Play className="ml-0.5 size-5 fill-current" />
              )}
            </span>
          </button>
        )}
        {waiting && progress && (progress.total > 0 || progress.bytes > 0) ? (
          <span
            role="status"
            className="absolute right-2 bottom-2 max-w-[calc(100%-1rem)] rounded-md border border-media-surface-border bg-media-surface px-1.5 text-xs text-media-paper-foreground backdrop-blur-md"
          >
            <TransferLine bytes={progress.bytes} total={progress.total} />
          </span>
        ) : null}
        {!started && length > 0 ? (
          <span className="pointer-events-none absolute right-2 bottom-2 rounded-md border border-media-surface-border bg-media-surface px-1.5 text-xs text-media-paper-foreground tabular-nums backdrop-blur-md">
            {mediaClock(length)}
          </span>
        ) : null}
        <div
          className={cn(
            'absolute top-2 right-2 transition-opacity motion-reduce:transition-none',
            playing &&
              'opacity-0 group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100'
          )}
        >
          {action}
        </div>
      </div>
      <div className="flex w-[min(24rem,100%)] min-w-0 items-baseline gap-2 text-xs text-chat-foreground-faint">
        <ChatFileName name={name} />
        <span
          className={cn('max-w-[60%] shrink-0 truncate tabular-nums', failed && 'text-destructive')}
          aria-live="polite"
        >
          {caption}
        </span>
      </div>
    </div>
  )
}
