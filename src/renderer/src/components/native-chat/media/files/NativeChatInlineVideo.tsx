import { useEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMediaPlayback } from '@/components/editor/document-media/use-media-playback'
import { setWithLRU } from '@/components/editor/model-lifetime/retention/editor-view-state-cache'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  chatFileBaseName,
  splitChatFileName
} from '../../../../../../shared/native-chat/attachments/chat-file-name'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  diagnoseInlineVideo,
  useInlineVideoSource,
  type InlineVideoProblem
} from './use-inline-video-source'

type VideoSize = { width: number; height: number }

// Kept past the row, so scrolling back to a video lays it out at once.
const knownSizes = new Map<string, VideoSize>()

/** A landscape video fills the message; a portrait one is as tall as a landscape one would be. */
function frameStyle(size: VideoSize | undefined): React.CSSProperties {
  const ratio = size ? size.width / size.height : 16 / 9
  return {
    aspectRatio: String(ratio),
    width: ratio > 1 ? '100%' : `min(100%, calc(max(24rem, 56.25cqw) * ${ratio}))`
  }
}

/** A video played where it sits in the chat: first picture and Play, then the browser's own controls. */
export function NativeChatInlineVideo({
  path,
  target,
  visible,
  caption,
  action,
  onProblem
}: {
  path: string
  target: RuntimeClientTarget
  /** False while this chat is mounted but not shown. */
  visible: boolean
  /** The file's type, size and download state. */
  caption: string
  /** The download button, over the picture's corner. */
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
  const { src, progress } = useInlineVideoSource({ path, target, wanted: started, onProblem })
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
  const name = chatFileBaseName(path)
  const { stem, extension } = splitChatFileName(name)
  const waiting = started && !src
  return (
    <div className="@container flex w-full min-w-0 flex-col gap-1" data-testid="chat-inline-video">
      <div
        className="group relative max-w-full overflow-hidden rounded-lg bg-black"
        style={frameStyle(size)}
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
          }}
          onError={() => {
            // Releasing the source also reports an error, on an element that has none.
            if (mediaRef.current?.getAttribute('src')) {
              void diagnoseInlineVideo(path, target).then(onProblem)
            }
          }}
        />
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
        {waiting && progress && progress.total > 0 ? (
          <span
            role="status"
            className="absolute inset-x-0 bottom-2 text-center text-xs text-white tabular-nums"
          >
            {`${Math.floor((progress.bytes * 100) / progress.total)}%`}
          </span>
        ) : null}
        <div
          className={cn(
            'absolute top-2 right-2 transition-opacity motion-reduce:transition-none',
            playing && 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
          )}
        >
          {action}
        </div>
      </div>
      <div className="flex min-w-0 items-baseline gap-2 text-xs text-chat-foreground-faint">
        <span className="flex min-w-0" title={name}>
          <span className="truncate">{stem}</span>
          <span className="shrink-0">{extension}</span>
        </span>
        <span className="max-w-[60%] shrink-0 truncate tabular-nums" aria-live="polite">
          {caption}
        </span>
      </div>
    </div>
  )
}
